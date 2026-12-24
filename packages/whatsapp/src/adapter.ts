import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Adapter, Capability, Connector, ConnectorOwner } from '@ahpd/sdk';
import type { GraphClient, TemplateListFilter } from './graph.js';
import type { ChoiceOption, InboundEvent, OutboundMessage, StoredWhatsAppMessage, WhatsAppConnectorConfig } from './types.js';
import type { WebhookMonitor } from './views.js';

export const WHATSAPP_ADAPTER = 'whatsapp';

const BUSINESS_VERTICALS = [
  'UNDEFINED',
  'OTHER',
  'AUTO',
  'BEAUTY',
  'APPAREL',
  'EDU',
  'ENTERTAIN',
  'EVENT_PLAN',
  'FINANCE',
  'GROCERY',
  'GOVT',
  'HOTEL',
  'HEALTH',
  'NONPROFIT',
  'PROF_SERVICES',
  'RETAIL',
  'TRAVEL',
  'RESTAURANT',
  'NOT_A_BIZ',
] as const;

const clamp = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, Math.max(1, max - 1))}…`;

const TEMPLATE_SEND_COMPONENT_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['header', 'body', 'button'], description: 'Template section receiving parameters.' },
    sub_type: { type: 'string', enum: ['quick_reply', 'url'], description: 'Button sub-type (required when type is button).' },
    index: { type: 'string', description: 'Zero-based button index when type is button.' },
    parameters: {
      type: 'array',
      description: 'Parameter values substituted into this component.',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['text', 'currency', 'date_time', 'image', 'document', 'video', 'payload'] },
          text: { type: 'string', description: 'Text parameter value.' },
          payload: { type: 'string', description: 'Quick-reply button payload.' },
          parameter_name: { type: 'string', description: 'Named parameter key when using NAMED parameter format.' },
          image: { type: 'object', properties: { id: { type: 'string' }, link: { type: 'string' } } },
          document: { type: 'object', properties: { id: { type: 'string' }, link: { type: 'string' }, filename: { type: 'string' } } },
          video: { type: 'object', properties: { id: { type: 'string' }, link: { type: 'string' } } },
        },
        required: ['type'],
      },
    },
  },
  required: ['type'],
} as const;

const TEMPLATE_DEF_COMPONENT_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['HEADER', 'BODY', 'FOOTER', 'BUTTONS'], description: 'Component type.' },
    format: { type: 'string', enum: ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'], description: 'Header format (when type is HEADER).' },
    text: { type: 'string', description: 'Component text (may include {{1}} or {{name}} placeholders).' },
    buttons: {
      type: 'array',
      description: 'Buttons (when type is BUTTONS).',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'COPY_CODE'] },
          text: { type: 'string', description: 'Button label.' },
          url: { type: 'string', description: 'Target URL (when button type is URL).' },
          phone_number: { type: 'string', description: 'Phone number (when button type is PHONE_NUMBER).' },
          example: { type: 'array', items: { type: 'string' }, description: 'Example values for dynamic URL or copy-code buttons.' },
        },
        required: ['type', 'text'],
      },
    },
    example: {
      type: 'object',
      description: 'Sample parameter values required by Meta when the component contains variables or media.',
      properties: {
        header_text: { type: 'array', items: { type: 'string' } },
        body_text: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
        header_handle: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  required: ['type'],
} as const;

const CONTACT_CARD_SCHEMA = {
  type: 'object',
  properties: {
    name: {
      type: 'object',
      properties: {
        formatted_name: { type: 'string', description: 'Full display name.' },
        first_name: { type: 'string' },
        last_name: { type: 'string' },
        middle_name: { type: 'string' },
        prefix: { type: 'string' },
        suffix: { type: 'string' },
      },
      required: ['formatted_name'],
    },
    phones: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          phone: { type: 'string' },
          type: { type: 'string', description: 'e.g. CELL, WORK, HOME.' },
          wa_id: { type: 'string' },
        },
        required: ['phone'],
      },
    },
    emails: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          email: { type: 'string' },
          type: { type: 'string', description: 'e.g. WORK, HOME.' },
        },
        required: ['email'],
      },
    },
    org: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        department: { type: 'string' },
        title: { type: 'string' },
      },
    },
    urls: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          type: { type: 'string', description: 'e.g. WORK, HOME.' },
        },
        required: ['url'],
      },
    },
  },
  required: ['name'],
} as const;

const cleanStr = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const baseRecipient = (input: Record<string, unknown>): {
  to: string;
  isGroup: boolean;
  replyTo?: string;
  base: Record<string, unknown>;
} => {
  const to = String(input['to'] ?? '').trim();
  if (to === '') throw new Error('to is required');
  const isGroup = input['isGroup'] === true;
  const replyTo = cleanStr(input['replyTo']);
  const base: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: isGroup ? 'group' : 'individual',
    to,
    ...(replyTo === undefined ? {} : { context: { message_id: replyTo } }),
  };
  return { to, isGroup, ...(replyTo === undefined ? {} : { replyTo }), base };
};

export const WHATSAPP_CAPABILITIES: Capability[] = [
  {
    type: 'view',
    name: 'main',
    title: 'Webhook activity',
    description: 'Last 10 webhook deliveries, auth failures (401/403), and phone_number_id alerts for this connector.',
  },
  {
    type: 'receive',
    name: 'webhook',
    title: 'Meta Cloud API Webhook',
    description: 'Receives WhatsApp Business Cloud API messages, reactions, statuses, and group events.',
    path: '/plugins/whatsapp',
  },
  // --- Messaging ---
  {
    type: 'action',
    name: 'send_message',
    title: 'Send WhatsApp Message',
    description: 'Send a text message (or adaptive interactive choices) to a WhatsApp phone number, BSUID, or group.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        text: { type: 'string', description: 'Message body text.' },
        preview_url: { type: 'boolean', description: 'Whether WhatsApp should render a link preview for URLs in text.' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
        choices: {
          type: 'array',
          description: 'Optional interactive choices (<=3 reply buttons, 4-10 list rows, >10 numbered text).',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['key', 'label'],
          },
        },
      },
      required: ['to', 'text'],
    },
  },
  {
    type: 'action',
    name: 'send_file',
    title: 'Send WhatsApp File',
    description: 'Send an image, audio, video, or document via public URL, Meta media ID, or local file upload.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number, BSUID, or group id.' },
        media: { type: 'string', enum: ['image', 'audio', 'video', 'document'], description: 'Media type.' },
        uri: { type: 'string', description: 'Public https:// URL, Meta media ID, or local file path to upload.' },
        caption: { type: 'string', description: 'Optional caption (not supported on audio).' },
        filename: { type: 'string', description: 'Optional filename for documents.' },
        mime: { type: 'string', description: 'Optional MIME type when uploading a local file.' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
      },
      required: ['to', 'media', 'uri'],
    },
  },
  {
    type: 'action',
    name: 'send_template',
    title: 'Send WhatsApp Template',
    description: 'Send an approved WhatsApp Business template message (allowed outside the 24-hour customer service window).',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number or BSUID.' },
        name: { type: 'string', description: 'Approved template name.' },
        language: { type: 'string', description: 'Language code (e.g. pt_BR, en_US). Defaults to en_US.' },
        values: { type: 'array', items: { type: 'string' }, description: 'Simple positional body text parameter values.' },
        components: {
          type: 'array',
          description: 'Full Meta template components array (header, body, button parameters) when you need advanced parameters.',
          items: TEMPLATE_SEND_COMPONENT_SCHEMA,
        },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
      },
      required: ['to', 'name'],
    },
  },
  {
    type: 'action',
    name: 'send_interactive_buttons',
    title: 'Send Interactive Buttons',
    description: 'Send an interactive WhatsApp message with 1 to 3 quick-reply buttons (button titles max 20 characters).',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        body: { type: 'string', description: 'Main message body text (max 1024 characters).' },
        buttons: {
          type: 'array',
          description: '1 to 3 quick-reply buttons.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Unique button payload id returned in webhook when tapped (max 256 chars).' },
              title: { type: 'string', description: 'Visible button label (max 20 characters).' },
            },
            required: ['id', 'title'],
          },
        },
        header: { type: 'string', description: 'Optional text header (max 60 characters).' },
        footer: { type: 'string', description: 'Optional footer text (max 60 characters).' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
      },
      required: ['to', 'body', 'buttons'],
    },
  },
  {
    type: 'action',
    name: 'send_interactive_list',
    title: 'Send Interactive List',
    description: 'Send an interactive WhatsApp list message with grouped sections and selectable rows (up to 10 total rows).',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        body: { type: 'string', description: 'Main message body text (max 1024 characters).' },
        button: { type: 'string', description: 'Label of the button that opens the list drawer (max 20 characters).' },
        sections: {
          type: 'array',
          description: '1 to 10 sections containing up to 10 total selectable rows.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Section heading (max 24 characters).' },
              rows: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', description: 'Row id returned when selected (max 200 chars).' },
                    title: { type: 'string', description: 'Row title (max 24 characters).' },
                    description: { type: 'string', description: 'Optional row description (max 72 characters).' },
                  },
                  required: ['id', 'title'],
                },
              },
            },
            required: ['rows'],
          },
        },
        header: { type: 'string', description: 'Optional text header (max 60 characters).' },
        footer: { type: 'string', description: 'Optional footer text (max 60 characters).' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
      },
      required: ['to', 'body', 'button', 'sections'],
    },
  },
  {
    type: 'action',
    name: 'send_interactive_cta_url',
    title: 'Send Interactive CTA URL',
    description: 'Send an interactive Call-to-Action button that opens an external URL when tapped.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        body: { type: 'string', description: 'Main message body text (max 1024 characters).' },
        display_text: { type: 'string', description: 'Label shown on the CTA button (max 20 characters).' },
        url: { type: 'string', description: 'Destination https:// URL opened when the button is tapped.' },
        header: { type: 'string', description: 'Optional text header (max 60 characters).' },
        footer: { type: 'string', description: 'Optional footer text (max 60 characters).' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
      },
      required: ['to', 'body', 'display_text', 'url'],
    },
  },
  {
    type: 'action',
    name: 'send_location',
    title: 'Send Location',
    description: 'Send a map location pin with latitude, longitude, and optional place name and address.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        latitude: { type: 'number', description: 'Location latitude in decimal degrees.' },
        longitude: { type: 'number', description: 'Location longitude in decimal degrees.' },
        name: { type: 'string', description: 'Optional location/place name.' },
        address: { type: 'string', description: 'Optional street address shown beneath the name.' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
      },
      required: ['to', 'latitude', 'longitude'],
    },
  },
  {
    type: 'action',
    name: 'send_contact',
    title: 'Send Contact',
    description: 'Send one or more rich contact cards (vCard) to a WhatsApp recipient.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        formatted_name: { type: 'string', description: 'Full display name of the contact (required unless passing a contacts array).' },
        first_name: { type: 'string', description: 'Contact first name.' },
        last_name: { type: 'string', description: 'Contact last name.' },
        phone: { type: 'string', description: 'Contact phone number.' },
        email: { type: 'string', description: 'Contact email address.' },
        organization: { type: 'string', description: 'Contact company or organization name.' },
        contacts: {
          type: 'array',
          description: 'Optional full Meta contacts array when sending multiple or deeply structured contact cards.',
          items: CONTACT_CARD_SCHEMA,
        },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
      },
      required: ['to'],
    },
  },
  {
    type: 'action',
    name: 'send_reaction',
    title: 'Send Reaction',
    description: 'Send or remove an emoji reaction on a WhatsApp message.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number, BSUID, or group id.' },
        messageId: { type: 'string', description: 'Target message id (wamid).' },
        emoji: { type: 'string', description: 'Emoji character, or empty string to remove the reaction.' },
        isGroup: { type: 'boolean', description: 'True when reacting in a WhatsApp group.' },
      },
      required: ['to', 'messageId', 'emoji'],
    },
  },
  {
    type: 'action',
    name: 'mark_message_as_read',
    title: 'Mark Message as Read',
    description: 'Mark an incoming WhatsApp message as read (blue ticks) and optionally display a typing indicator.',
    input: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'Incoming WhatsApp message id (wamid) to mark as read.' },
        typing: { type: 'boolean', description: 'When true, also displays a typing indicator to the customer.' },
      },
      required: ['messageId'],
    },
  },
  {
    type: 'action',
    name: 'read_messages',
    title: 'Read Stored WhatsApp Messages',
    description: 'Read stored inbound and outbound WhatsApp messages kept by this connector.',
    input: {
      type: 'object',
      properties: {
        chatId: { type: 'string', description: 'Optional filter by chat/sender id (BSUID, phone, or group id).' },
        limit: { type: 'number', description: 'Maximum messages to return (default 50).' },
      },
    },
  },
  // --- Media ---
  {
    type: 'action',
    name: 'upload_media',
    title: 'Upload Media',
    description: 'Upload a file (from a local path or base64 content) to Meta WhatsApp Media API and receive a reusable media ID.',
    input: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Local file path to upload (provide either path or data).' },
        data: { type: 'string', description: 'Base64-encoded file bytes (provide either data or path).' },
        mime: { type: 'string', description: 'MIME type (e.g. image/jpeg, application/pdf, audio/ogg).' },
        filename: { type: 'string', description: 'Optional filename.' },
      },
      required: ['mime'],
    },
  },
  {
    type: 'action',
    name: 'get_media_url',
    title: 'Get Media URL',
    description: 'Fetch the temporary download URL, MIME type, SHA-256 hash, and file size for a WhatsApp media ID.',
    input: {
      type: 'object',
      properties: {
        mediaId: { type: 'string', description: 'Meta WhatsApp media ID.' },
      },
      required: ['mediaId'],
    },
  },
  {
    type: 'action',
    name: 'download_media',
    title: 'Download Media',
    description: 'Download media bytes from Meta by media ID, returning base64 data (and optionally saving to a local file path).',
    input: {
      type: 'object',
      properties: {
        mediaId: { type: 'string', description: 'Meta WhatsApp media ID.' },
        saveTo: { type: 'string', description: 'Optional local file path to write the downloaded bytes to.' },
      },
      required: ['mediaId'],
    },
  },
  // --- Message Templates (WABA) ---
  {
    type: 'action',
    name: 'list_message_templates',
    title: 'List Message Templates',
    description: 'List message templates configured on the WhatsApp Business Account (WABA), with optional filters.',
    input: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Optional exact template name filter.' },
        status: { type: 'string', enum: ['APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED'], description: 'Optional status filter.' },
        category: { type: 'string', enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION'], description: 'Optional category filter.' },
        language: { type: 'string', description: 'Optional language code filter (e.g. pt_BR, en_US).' },
        limit: { type: 'number', description: 'Maximum templates to return (default 100).' },
      },
    },
  },
  {
    type: 'action',
    name: 'create_message_template',
    title: 'Create Message Template',
    description: 'Submit a new WhatsApp message template on the WABA for Meta approval.',
    input: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Lowercase alphanumeric/underscore template name (e.g. order_update).' },
        language: { type: 'string', description: 'Language and locale code (e.g. pt_BR, en_US).' },
        category: { type: 'string', enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION'], description: 'Template category.' },
        components: {
          type: 'array',
          description: 'Meta template components (HEADER, BODY, FOOTER, BUTTONS).',
          items: TEMPLATE_DEF_COMPONENT_SCHEMA,
        },
        parameter_format: { type: 'string', enum: ['POSITIONAL', 'NAMED'], description: 'Optional parameter format.' },
        allow_category_change: { type: 'boolean', description: 'Allow Meta to assign the most appropriate category on review.' },
      },
      required: ['name', 'language', 'category', 'components'],
    },
  },
  {
    type: 'action',
    name: 'edit_message_template',
    title: 'Edit Message Template',
    description: 'Edit the components or category of an existing WhatsApp message template by its template ID.',
    input: {
      type: 'object',
      properties: {
        templateId: { type: 'string', description: 'Template ID (from list_message_templates).' },
        category: { type: 'string', enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION'], description: 'Updated category.' },
        components: {
          type: 'array',
          description: 'Updated Meta template components.',
          items: TEMPLATE_DEF_COMPONENT_SCHEMA,
        },
      },
      required: ['templateId'],
    },
  },
  {
    type: 'action',
    name: 'delete_message_template',
    title: 'Delete Message Template',
    description: 'Delete a WhatsApp message template by name (or a single language variant when hsm_id is given).',
    input: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Template name to delete.' },
        hsm_id: { type: 'string', description: 'Optional template ID (hsm_id) to delete only that specific language variant.' },
      },
      required: ['name'],
    },
  },
  // --- Phone Numbers & Business Profile ---
  {
    type: 'action',
    name: 'list_phone_numbers',
    title: 'List Phone Numbers',
    description: 'List all WhatsApp Business phone numbers registered under the configured WABA.',
    input: {
      type: 'object',
      properties: {
        waba_id: { type: 'string', description: 'Optional WABA ID (defaults to this connector\'s wabaId).' },
      },
    },
  },
  {
    type: 'action',
    name: 'get_phone_number',
    title: 'Get Phone Number',
    description: 'Return details, verified name, quality rating, and messaging tier for a WhatsApp Business phone number.',
    input: {
      type: 'object',
      properties: {
        phone_number_id: { type: 'string', description: 'Optional phone number ID (defaults to this connector\'s phoneNumberId).' },
      },
    },
  },
  {
    type: 'action',
    name: 'get_business_profile',
    title: 'Get Business Profile',
    description: 'Return the WhatsApp Business profile attached to the phone number (about, address, description, email, websites, vertical, photo).',
    input: {
      type: 'object',
      properties: {
        phone_number_id: { type: 'string', description: 'Optional phone number ID (defaults to this connector\'s phoneNumberId).' },
      },
    },
  },
  {
    type: 'action',
    name: 'update_business_profile',
    title: 'Update Business Profile',
    description: 'Update the WhatsApp Business profile of a phone number: about, address, description, email, websites, and vertical. Only filled fields are sent so untouched values are preserved.',
    input: {
      type: 'object',
      properties: {
        phone_number_id: { type: 'string', description: 'Optional phone number ID (defaults to this connector\'s phoneNumberId).' },
        about: { type: 'string', description: 'Short status line, max 139 characters.' },
        address: { type: 'string', description: 'Business street address.' },
        description: { type: 'string', description: 'Business description, max 512 characters.' },
        email: { type: 'string', description: 'Contact email address.' },
        websites: { type: 'array', items: { type: 'string' }, description: 'Up to two website URLs.' },
        vertical: { type: 'string', enum: [...BUSINESS_VERTICALS], description: 'Industry shown on the business profile.' },
      },
    },
  },
  {
    type: 'action',
    name: 'set_profile_picture',
    title: 'Set Profile Picture',
    description: 'Update the WhatsApp Business profile picture using a Meta media handle.',
    input: {
      type: 'object',
      properties: {
        handle: { type: 'string', description: 'Uploaded Meta profile picture handle.' },
        phone_number_id: { type: 'string', description: 'Optional phone number ID (defaults to this connector\'s phoneNumberId).' },
      },
      required: ['handle'],
    },
  },
  // --- Groups & Simulation ---
  {
    type: 'action',
    name: 'create_group',
    title: 'Create WhatsApp Group',
    description: 'Create a WhatsApp Business group via the official Groups API (requires Official Business Account, up to 8 participants).',
    input: {
      type: 'object',
      properties: {
        subject: { type: 'string', description: 'Group subject/title.' },
        description: { type: 'string', description: 'Optional group description.' },
      },
      required: ['subject'],
    },
  },
  {
    type: 'action',
    name: 'get_group_invite_link',
    title: 'Get Group Invite Link',
    description: 'Fetch the invite link for a WhatsApp Business group.',
    input: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: 'WhatsApp group id.' },
      },
      required: ['groupId'],
    },
  },
  {
    type: 'action',
    name: 'simulate_inbound',
    title: 'Simulate Inbound WhatsApp Message',
    description: 'Inject a simulated inbound WhatsApp message (or button choice) into ahpd messaging to test flows, bots, and inbox locally without Meta.',
    input: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Sender BSUID or phone number (e.g. BR.12345 or +5511999990000).' },
        phone: { type: 'string', description: 'Optional sender phone number.' },
        name: { type: 'string', description: 'Sender display name.' },
        text: { type: 'string', description: 'Inbound message text.' },
        choiceKey: { type: 'string', description: 'Optional button/list choice key to simulate tapping an option.' },
        groupId: { type: 'string', description: 'Optional group id for simulated group messages.' },
      },
      required: ['from', 'text'],
    },
  },
];

export interface WhatsAppAdapterDeps {
  defaultGraphVersion: string;
  graph: GraphClient;
  connectors: Map<string, WhatsAppConnectorConfig>;
  storeMessage(msg: StoredWhatsAppMessage): Promise<void>;
  readMessages(connectorId: string, chatId?: string, limit?: number): Promise<StoredWhatsAppMessage[]>;
  emitInbound(event: InboundEvent): Promise<void>;
  monitor?: WebhookMonitor;
}

const configFromConnector = (connector: Connector, defaultGraphVersion: string): WhatsAppConnectorConfig => {
  const cfg = connector.config;
  const phoneNumberId = typeof cfg['phoneNumberId'] === 'string' ? cfg['phoneNumberId'].trim() : '';
  const wabaId = typeof cfg['wabaId'] === 'string' && cfg['wabaId'].trim() !== '' ? cfg['wabaId'].trim() : undefined;
  const graphVersion = typeof cfg['graphVersion'] === 'string' && cfg['graphVersion'].trim() !== '' ? cfg['graphVersion'].trim() : defaultGraphVersion;
  const responder = typeof cfg['responder'] === 'string' && cfg['responder'].trim() !== '' ? cfg['responder'].trim() : undefined;
  const token = typeof cfg['token'] === 'string' ? cfg['token'].trim() : '';
  const appSecret = typeof cfg['appSecret'] === 'string' ? cfg['appSecret'].trim() : '';
  const verifyToken = typeof cfg['verifyToken'] === 'string' ? cfg['verifyToken'].trim() : '';
  return {
    id: connector.id,
    owner: connector.owner as ConnectorOwner,
    phoneNumberId,
    ...(wabaId === undefined ? {} : { wabaId }),
    graphVersion,
    token,
    appSecret,
    verifyToken,
    ...(responder === undefined ? {} : { responder }),
    allowPersons: cfg['allowPersons'] !== false,
    simulate: cfg['simulate'] === true,
  };
};

export function createWhatsAppAdapter(deps: WhatsAppAdapterDeps): Adapter {
  const recordOutbound = async (
    cfg: WhatsAppConnectorConfig,
    to: string,
    externalId: string,
    messageType: string,
    text: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    await deps.storeMessage({
      id: `wa-${randomUUID().slice(0, 12)}`,
      connectorId: cfg.id,
      externalId,
      chatId: to,
      senderId: cfg.phoneNumberId,
      direction: 'outbound',
      messageType,
      text,
      status: 'sent',
      timestamp: new Date().toISOString(),
      payload,
    });
  };

  return {
    name: WHATSAPP_ADAPTER,
    title: 'WhatsApp Business',
    description: 'WhatsApp Business Cloud API phone number: webhooks, messaging inbox bridge, and MCP actions.',
    icons: [{ src: 'mark:whatsapp' }],
    schema: {
      type: 'object',
      properties: {
        phoneNumberId: { type: 'string', title: 'Phone Number ID', description: 'Meta WhatsApp Business Phone Number ID.' },
        wabaId: { type: 'string', title: 'WABA ID', description: 'WhatsApp Business Account ID (needed for template & phone number management).' },
        graphVersion: { type: 'string', title: 'Graph API Version', description: 'Meta Graph API version (default v25.0).' },
        token: { type: 'string', title: 'Access Token', format: 'password', description: 'Permanent system-user access token (stored in vault).' },
        appSecret: { type: 'string', title: 'App Secret', format: 'password', description: 'Meta App Secret for HMAC-SHA256 webhook verification.' },
        verifyToken: { type: 'string', title: 'Webhook Verify Token', format: 'password', description: 'Shared token for Meta GET webhook challenge.' },
        responder: { type: 'string', title: 'Default Responder', description: 'Optional default responder URI, such as flow://support-welcome or bot://support.' },
        allowPersons: { type: 'boolean', title: 'Allow Linked Persons', description: 'Let host users link their WhatsApp account on this number (default true).' },
        simulate: { type: 'boolean', title: 'Simulate Mode', description: 'Run locally without hitting graph.facebook.com (for local testing and validation).' },
      },
      required: ['phoneNumberId'],
    },
    capabilities: WHATSAPP_CAPABILITIES,

    open: (connector, view) => {
      const parsed = configFromConnector(connector, deps.defaultGraphVersion);
      deps.connectors.set(connector.id, parsed);
      deps.monitor?.attach(connector.id, parsed.phoneNumberId, view);
      return () => {
        deps.connectors.delete(connector.id);
        deps.monitor?.detach(connector.id);
      };
    },

    check: async (connector) => {
      const cfg = configFromConnector(connector, deps.defaultGraphVersion);
      if (cfg.phoneNumberId === '') return { result: 'failed', message: 'phoneNumberId is required' };
      if (cfg.simulate) return { result: 'ok', message: 'WhatsApp connector ready (simulate mode)' };
      if (cfg.token === '') return { result: 'denied', message: 'Access token is missing' };
      try {
        await deps.graph.getProfile(cfg);
        return { result: 'ok', message: `Connected to Meta Graph API (${cfg.graphVersion})` };
      }
      catch (error) {
        return { result: 'failed', message: error instanceof Error ? error.message : String(error) };
      }
    },

    run: async (connector, action, input) => {
      const cfg = deps.connectors.get(connector.id) ?? configFromConnector(connector, deps.defaultGraphVersion);

      if (action === 'send_message') {
        const { to, isGroup, replyTo, base } = baseRecipient(input);
        const text = String(input['text'] ?? '');
        if (Array.isArray(input['choices']) && input['choices'].length > 0) {
          const options: ChoiceOption[] = input['choices'].map((one: Record<string, unknown>) => ({
            key: String(one['key']),
            label: String(one['label']),
            ...(typeof one['description'] === 'string' ? { description: one['description'] } : {}),
          }));
          const outbound: OutboundMessage = { kind: 'choices', text, options, ...(replyTo ? { replyTo } : {}) };
          const sent = await deps.graph.sendMessage(cfg, { chatId: to, isGroup }, outbound);
          await recordOutbound(cfg, to, sent.externalId, 'choices', text, sent.payload);
          return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
        }
        const payload = {
          ...base,
          type: 'text',
          text: { preview_url: input['preview_url'] === true, body: text },
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        await recordOutbound(cfg, to, sent.externalId, 'text', text, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_file') {
        const { to, isGroup, replyTo } = baseRecipient(input);
        const media = String(input['media'] ?? 'document') as 'image' | 'audio' | 'video' | 'document';
        let uri = String(input['uri'] ?? '').trim();
        if (uri === '') throw new Error('uri is required');
        // If uri looks like a local filesystem path, upload it to Meta Media API first.
        if (!/^https?:\/\//i.test(uri) && (uri.startsWith('/') || uri.startsWith('./') || uri.includes('/'))) {
          const bytes = await readFile(uri);
          const mime = cleanStr(input['mime']) ?? 'application/octet-stream';
          const uploaded = await deps.graph.uploadMedia(cfg, new Uint8Array(bytes), mime, cleanStr(input['filename']) ?? basename(uri));
          uri = uploaded.id;
        }
        const sent = await deps.graph.sendMessage(cfg, { chatId: to, isGroup }, {
          kind: 'media',
          media,
          uri,
          ...(typeof input['caption'] === 'string' ? { caption: input['caption'] } : {}),
          ...(typeof input['filename'] === 'string' ? { filename: input['filename'] } : {}),
          ...(replyTo === undefined ? {} : { replyTo }),
        });
        await recordOutbound(cfg, to, sent.externalId, media, typeof input['caption'] === 'string' ? input['caption'] : `[${media}: ${uri}]`, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_template') {
        const { to, base } = baseRecipient(input);
        const name = String(input['name'] ?? '').trim();
        if (name === '') throw new Error('name is required');
        const language = cleanStr(input['language']) ?? 'en_US';
        const components = Array.isArray(input['components'])
          ? input['components']
          : Array.isArray(input['values']) && input['values'].length > 0
            ? [{ type: 'body', parameters: input['values'].map((val) => ({ type: 'text', text: String(val) })) }]
            : undefined;
        const payload: Record<string, unknown> = {
          ...base,
          type: 'template',
          template: {
            name,
            language: { code: language },
            ...(components === undefined ? {} : { components }),
          },
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        await recordOutbound(cfg, to, sent.externalId, 'template', `[template: ${name}]`, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_interactive_buttons') {
        const { to, base } = baseRecipient(input);
        const body = String(input['body'] ?? '').trim();
        const rawButtons = Array.isArray(input['buttons']) ? input['buttons'] as Record<string, unknown>[] : [];
        if (body === '' || rawButtons.length === 0) throw new Error('body and at least one button are required');
        if (rawButtons.length > 3) throw new Error('WhatsApp interactive buttons support at most 3 buttons');
        const header = cleanStr(input['header']);
        const footer = cleanStr(input['footer']);
        const buttons = rawButtons.map((btn, idx) => ({
          type: 'reply',
          reply: {
            id: clamp(String(btn['id'] ?? `btn_${idx + 1}`), 256),
            title: clamp(String(btn['title'] ?? `Option ${idx + 1}`), 20),
          },
        }));
        const payload: Record<string, unknown> = {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'button',
            ...(header === undefined ? {} : { header: { type: 'text', text: clamp(header, 60) } }),
            body: { text: clamp(body, 1024) },
            ...(footer === undefined ? {} : { footer: { text: clamp(footer, 60) } }),
            action: { buttons },
          },
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        await recordOutbound(cfg, to, sent.externalId, 'interactive_buttons', body, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_interactive_list') {
        const { to, base } = baseRecipient(input);
        const body = String(input['body'] ?? '').trim();
        const button = String(input['button'] ?? '').trim();
        const rawSections = Array.isArray(input['sections']) ? input['sections'] as Record<string, unknown>[] : [];
        if (body === '' || button === '' || rawSections.length === 0) {
          throw new Error('body, button, and at least one section are required');
        }
        const header = cleanStr(input['header']);
        const footer = cleanStr(input['footer']);
        const sections = rawSections.map((sec) => {
          const secTitle = cleanStr(sec['title']);
          const rawRows = Array.isArray(sec['rows']) ? sec['rows'] as Record<string, unknown>[] : [];
          return {
            ...(secTitle === undefined ? {} : { title: clamp(secTitle, 24) }),
            rows: rawRows.map((row, idx) => {
              const desc = cleanStr(row['description']);
              return {
                id: clamp(String(row['id'] ?? `row_${idx + 1}`), 200),
                title: clamp(String(row['title'] ?? `Item ${idx + 1}`), 24),
                ...(desc === undefined ? {} : { description: clamp(desc, 72) }),
              };
            }),
          };
        });
        const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0);
        if (totalRows === 0) throw new Error('sections must contain at least one row');
        if (totalRows > 10) throw new Error('WhatsApp interactive lists support at most 10 total rows across all sections');
        const payload: Record<string, unknown> = {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'list',
            ...(header === undefined ? {} : { header: { type: 'text', text: clamp(header, 60) } }),
            body: { text: clamp(body, 1024) },
            ...(footer === undefined ? {} : { footer: { text: clamp(footer, 60) } }),
            action: { button: clamp(button, 20), sections },
          },
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        await recordOutbound(cfg, to, sent.externalId, 'interactive_list', body, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_interactive_cta_url') {
        const { to, base } = baseRecipient(input);
        const body = String(input['body'] ?? '').trim();
        const displayText = String(input['display_text'] ?? '').trim();
        const url = String(input['url'] ?? '').trim();
        if (body === '' || displayText === '' || url === '') {
          throw new Error('body, display_text, and url are required');
        }
        const header = cleanStr(input['header']);
        const footer = cleanStr(input['footer']);
        const payload: Record<string, unknown> = {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'cta_url',
            ...(header === undefined ? {} : { header: { type: 'text', text: clamp(header, 60) } }),
            body: { text: clamp(body, 1024) },
            ...(footer === undefined ? {} : { footer: { text: clamp(footer, 60) } }),
            action: {
              name: 'cta_url',
              parameters: {
                display_text: clamp(displayText, 20),
                url,
              },
            },
          },
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        await recordOutbound(cfg, to, sent.externalId, 'interactive_cta_url', `${body} (${url})`, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_location') {
        const { to, base } = baseRecipient(input);
        const latitude = Number(input['latitude']);
        const longitude = Number(input['longitude']);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          throw new Error('latitude and longitude must be finite numbers');
        }
        const name = cleanStr(input['name']);
        const address = cleanStr(input['address']);
        const payload: Record<string, unknown> = {
          ...base,
          type: 'location',
          location: {
            latitude,
            longitude,
            ...(name === undefined ? {} : { name }),
            ...(address === undefined ? {} : { address }),
          },
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        await recordOutbound(cfg, to, sent.externalId, 'location', name ?? `${latitude},${longitude}`, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_contact') {
        const { to, base } = baseRecipient(input);
        let contacts: Record<string, unknown>[];
        if (Array.isArray(input['contacts']) && input['contacts'].length > 0) {
          contacts = input['contacts'] as Record<string, unknown>[];
        }
        else {
          const formatted = cleanStr(input['formatted_name']) ?? cleanStr(input['name']);
          if (formatted === undefined) throw new Error('formatted_name (or contacts array) is required');
          const first = cleanStr(input['first_name']) ?? formatted.split(/\s+/)[0] ?? formatted;
          const last = cleanStr(input['last_name']);
          const phone = cleanStr(input['phone']);
          const email = cleanStr(input['email']);
          const org = cleanStr(input['organization']);
          contacts = [{
            name: {
              formatted_name: formatted,
              first_name: first,
              ...(last === undefined ? {} : { last_name: last }),
            },
            ...(phone === undefined ? {} : { phones: [{ phone, type: 'CELL' }] }),
            ...(email === undefined ? {} : { emails: [{ email, type: 'WORK' }] }),
            ...(org === undefined ? {} : { org: { company: org } }),
          }];
        }
        const payload: Record<string, unknown> = {
          ...base,
          type: 'contacts',
          contacts,
        };
        const sent = await deps.graph.sendRawMessage(cfg, payload);
        const firstContactName = typeof (contacts[0]?.['name'] as Record<string, unknown> | undefined)?.['formatted_name'] === 'string'
          ? String((contacts[0]!['name'] as Record<string, unknown>)['formatted_name'])
          : 'contact';
        await recordOutbound(cfg, to, sent.externalId, 'contacts', `[contact: ${firstContactName}]`, sent.payload);
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_reaction') {
        const to = String(input['to'] ?? '').trim();
        const messageId = String(input['messageId'] ?? '').trim();
        if (to === '' || messageId === '') throw new Error('to and messageId are required');
        await deps.graph.react(cfg, { chatId: to, isGroup: input['isGroup'] === true }, messageId, String(input['emoji'] ?? ''));
        return { ok: true, simulated: cfg.simulate };
      }

      if (action === 'mark_message_as_read') {
        const messageId = String(input['messageId'] ?? '').trim();
        if (messageId === '') throw new Error('messageId is required');
        await deps.graph.markRead(cfg, messageId, input['typing'] === true);
        return { ok: true, simulated: cfg.simulate };
      }

      if (action === 'read_messages') {
        const chatId = cleanStr(input['chatId']);
        const limit = typeof input['limit'] === 'number' && input['limit'] > 0 ? input['limit'] : 50;
        const messages = await deps.readMessages(cfg.id, chatId, limit);
        return { count: messages.length, messages };
      }

      if (action === 'upload_media') {
        const mime = cleanStr(input['mime']);
        if (mime === undefined) throw new Error('mime is required');
        const pathArg = cleanStr(input['path']);
        const dataArg = cleanStr(input['data']);
        if (pathArg === undefined && dataArg === undefined) throw new Error('Either path or base64 data is required');
        const bytes = pathArg !== undefined
          ? new Uint8Array(await readFile(pathArg))
          : new Uint8Array(Buffer.from(dataArg!, 'base64'));
        const filename = cleanStr(input['filename']) ?? (pathArg !== undefined ? basename(pathArg) : undefined);
        const uploaded = await deps.graph.uploadMedia(cfg, bytes, mime, filename);
        return {
          id: uploaded.id,
          mime,
          ...(filename === undefined ? {} : { filename }),
          size: bytes.byteLength,
          simulated: cfg.simulate,
        };
      }

      if (action === 'get_media_url') {
        const mediaId = cleanStr(input['mediaId']);
        if (mediaId === undefined) throw new Error('mediaId is required');
        return await deps.graph.getMediaUrl(cfg, mediaId);
      }

      if (action === 'download_media') {
        const mediaId = cleanStr(input['mediaId']);
        if (mediaId === undefined) throw new Error('mediaId is required');
        const downloaded = await deps.graph.downloadMedia(cfg, mediaId);
        const saveTo = cleanStr(input['saveTo']);
        if (saveTo !== undefined) {
          await writeFile(saveTo, downloaded.bytes);
        }
        return {
          mediaId,
          mime: downloaded.mime,
          size: downloaded.bytes.byteLength,
          base64: Buffer.from(downloaded.bytes).toString('base64'),
          ...(saveTo === undefined ? {} : { savedTo: saveTo }),
          simulated: cfg.simulate,
        };
      }

      if (action === 'list_message_templates') {
        const filter: TemplateListFilter = {
          ...(cleanStr(input['name']) === undefined ? {} : { name: cleanStr(input['name'])! }),
          ...(cleanStr(input['status']) === undefined ? {} : { status: cleanStr(input['status'])! }),
          ...(cleanStr(input['category']) === undefined ? {} : { category: cleanStr(input['category'])! }),
          ...(cleanStr(input['language']) === undefined ? {} : { language: cleanStr(input['language'])! }),
          ...(typeof input['limit'] === 'number' && input['limit'] > 0 ? { limit: input['limit'] } : {}),
        };
        const templates = await deps.graph.listTemplates(cfg, filter);
        return { count: templates.length, templates };
      }

      if (action === 'create_message_template') {
        const name = cleanStr(input['name']);
        const language = cleanStr(input['language']);
        const category = cleanStr(input['category']);
        const components = Array.isArray(input['components']) ? input['components'] : undefined;
        if (name === undefined || language === undefined || category === undefined || components === undefined || components.length === 0) {
          throw new Error('name, language, category, and components are required');
        }
        const body: Record<string, unknown> = {
          name,
          language,
          category,
          components,
          ...(cleanStr(input['parameter_format']) === undefined ? {} : { parameter_format: cleanStr(input['parameter_format']) }),
          ...(typeof input['allow_category_change'] === 'boolean' ? { allow_category_change: input['allow_category_change'] } : {}),
        };
        return await deps.graph.createTemplate(cfg, body);
      }

      if (action === 'edit_message_template') {
        const templateId = cleanStr(input['templateId']);
        if (templateId === undefined) throw new Error('templateId is required');
        const body: Record<string, unknown> = {
          ...(cleanStr(input['category']) === undefined ? {} : { category: cleanStr(input['category']) }),
          ...(Array.isArray(input['components']) ? { components: input['components'] } : {}),
        };
        if (Object.keys(body).length === 0) throw new Error('Provide at least one of category or components to edit');
        return await deps.graph.editTemplate(cfg, templateId, body);
      }

      if (action === 'delete_message_template') {
        const name = cleanStr(input['name']);
        if (name === undefined) throw new Error('name is required');
        return await deps.graph.deleteTemplate(cfg, name, cleanStr(input['hsm_id']));
      }

      if (action === 'list_phone_numbers') {
        const phoneNumbers = await deps.graph.listPhoneNumbers(cfg, cleanStr(input['waba_id']));
        return { count: phoneNumbers.length, phoneNumbers };
      }

      if (action === 'get_phone_number') {
        return await deps.graph.getPhoneNumber(cfg, cleanStr(input['phone_number_id']));
      }

      if (action === 'get_business_profile') {
        return await deps.graph.getProfile(cfg, cleanStr(input['phone_number_id']));
      }

      if (action === 'update_business_profile') {
        const phoneNumberId = cleanStr(input['phone_number_id']);
        const patch: Record<string, unknown> = {};
        for (const key of ['about', 'address', 'description', 'email', 'vertical'] as const) {
          const val = cleanStr(input[key]);
          if (val !== undefined) patch[key] = val;
        }
        if (Array.isArray(input['websites'])) {
          const sites = input['websites'].map((one) => String(one).trim()).filter((one) => one !== '');
          if (sites.length > 0) patch['websites'] = sites;
        }
        return await deps.graph.updateProfile(cfg, patch, phoneNumberId);
      }

      if (action === 'set_profile_picture') {
        const handle = cleanStr(input['handle']);
        if (handle === undefined) throw new Error('handle is required');
        return await deps.graph.setProfilePicture(cfg, handle, cleanStr(input['phone_number_id']));
      }

      if (action === 'create_group') {
        const subject = cleanStr(input['subject']);
        if (subject === undefined) throw new Error('subject is required');
        return await deps.graph.createGroup(cfg, subject, cleanStr(input['description']));
      }

      if (action === 'get_group_invite_link') {
        const groupId = cleanStr(input['groupId']);
        if (groupId === undefined) throw new Error('groupId is required');
        return await deps.graph.getGroupInviteLink(cfg, groupId);
      }

      if (action === 'simulate_inbound') {
        const from = String(input['from'] ?? '').trim();
        const text = String(input['text'] ?? '');
        if (from === '') throw new Error('from is required');
        const choiceKey = cleanStr(input['choiceKey']);
        const groupId = cleanStr(input['groupId']);
        const externalId = `wamid.sim.in.${randomUUID()}`;
        const timestamp = new Date().toISOString();
        const event: InboundEvent = {
          kind: 'message',
          platform: 'whatsapp',
          connectorId: cfg.id,
          ...(cfg.owner === undefined ? {} : { owner: cfg.owner }),
          ...(cfg.responder === undefined ? {} : { responder: cfg.responder }),
          allowPersons: cfg.allowPersons,
          externalId,
          timestamp,
          chatId: groupId ?? from,
          ...(groupId === undefined ? {} : { isGroup: true }),
          senderId: from,
          ...(cleanStr(input['name']) === undefined ? {} : { senderName: cleanStr(input['name'])! }),
          ...(cleanStr(input['phone']) === undefined ? {} : { senderPhone: cleanStr(input['phone'])! }),
          text,
          messageType: choiceKey !== undefined ? 'choice' : 'text',
          ...(choiceKey !== undefined ? { choiceKey, choiceLabel: text } : {}),
        };
        await deps.emitInbound(event);
        return { ok: true, externalId, connectorId: cfg.id };
      }

      throw new Error(`Unknown WhatsApp action: ${action}`);
    },
  };
}
