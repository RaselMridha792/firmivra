import type { AutomationModule } from '@firmivra/types';
import type { Def } from './logic.js';

// The popular rule templates a firm can install (idempotent by name: the table has no starter key).

const settings = {
  logAll: true,
  notifyOnFailureUserIds: [],
  addToCalendar: false,
} as Def['settings'];

export interface Starter {
  name: string;
  description: string;
  category: AutomationModule;
  definition: Def;
}

export const STARTERS: Starter[] = [
  {
    name: 'Overdue invoice reminder',
    description:
      'Reminds the client three days after an invoice is overdue, and makes a follow-up task.',
    category: 'INVOICES_PAYMENTS',
    definition: {
      trigger: {
        module: 'INVOICES_PAYMENTS',
        event: 'invoice.overdue',
        timing: 'AFTER',
        offsetValue: 3,
        offsetUnit: 'DAY',
      },
      matchMode: 'ALL',
      conditions: [],
      actions: [
        {
          id: 'remind',
          type: 'SEND_CLIENT_MESSAGE',
          config: {
            subject: 'A reminder about invoice {{record.label}}',
            body: 'Hello {{client.firstName}}, invoice {{record.label}} is past its due date. Please let us know if you have any questions.',
          },
          delayMinutes: 0,
          dependsOn: null,
        },
        {
          id: 'follow-up',
          type: 'CREATE_TASK',
          config: {
            title: 'Follow up on overdue invoice {{record.label}} for {{client.name}}',
            priority: 'HIGH',
            dueInDays: 3,
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
  {
    name: 'Deadline preparation task',
    description: 'Makes a preparation task a week before a client’s deadline.',
    category: 'COMPLIANCE_DEADLINES',
    definition: {
      trigger: {
        module: 'COMPLIANCE_DEADLINES',
        event: 'deadline.approaching',
        timing: 'BEFORE',
        offsetValue: 7,
        offsetUnit: 'DAY',
      },
      matchMode: 'ALL',
      conditions: [],
      actions: [
        {
          id: 'prepare',
          type: 'CREATE_TASK',
          config: {
            title: 'Prepare {{record.label}} for {{client.name}}',
            priority: 'MEDIUM',
            dueInDays: 5,
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
  {
    name: 'Welcome new client',
    description: 'Sends a welcome message to a new client and notes it on the record.',
    category: 'CLIENTS',
    definition: {
      trigger: { module: 'CLIENTS', event: 'client.created', timing: 'IMMEDIATE' },
      matchMode: 'ALL',
      conditions: [],
      actions: [
        {
          id: 'welcome',
          type: 'SEND_CLIENT_MESSAGE',
          config: {
            subject: 'Welcome to {{firm.name}}',
            body: 'Hello {{client.firstName}}, welcome to {{firm.name}}. We are glad to work with you.',
          },
          delayMinutes: 0,
          dependsOn: null,
        },
        {
          id: 'note',
          type: 'ADD_CLIENT_NOTE',
          config: { body: 'Welcome message sent on {{date.today}}.' },
          delayMinutes: 0,
          dependsOn: 'welcome',
        },
      ],
      settings,
    },
  },
  {
    name: 'Appointment preparation task',
    description: 'Makes a preparation task a day before an appointment.',
    category: 'APPOINTMENTS',
    definition: {
      trigger: {
        module: 'APPOINTMENTS',
        event: 'appointment.upcoming',
        timing: 'BEFORE',
        offsetValue: 1,
        offsetUnit: 'DAY',
      },
      matchMode: 'ALL',
      conditions: [],
      actions: [
        {
          id: 'prepare',
          type: 'CREATE_TASK',
          config: {
            title: 'Prepare for the appointment with {{client.name}}',
            priority: 'MEDIUM',
            dueInDays: 1,
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
  {
    name: 'Tax intake received: start preparation',
    description: 'Creates a preparation task when a client submits an intake form.',
    category: 'TAX_RETURNS',
    definition: {
      trigger: {
        module: 'INTAKE_FORMS',
        event: 'intake.submitted',
        timing: 'IMMEDIATE',
      },
      matchMode: 'ALL',
      conditions: [],
      actions: [
        {
          id: 'create-prep-task',
          type: 'CREATE_TASK',
          config: {
            title: 'Begin tax return preparation for {{client.name}}',
            priority: 'HIGH',
            dueInDays: 3,
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
  {
    name: 'Return in preparation: notify client',
    description: 'Sends an update to the client when their tax return moves to In Preparation.',
    category: 'TAX_RETURNS',
    definition: {
      trigger: {
        module: 'TAX_RETURNS',
        event: 'tax_return.status_changed',
        timing: 'IMMEDIATE',
      },
      matchMode: 'ALL',
      conditions: [{ field: 'workflowStatus', operator: 'IS', value: 'IN_PREPARATION' }],
      actions: [
        {
          id: 'notify-prep',
          type: 'SEND_CLIENT_MESSAGE',
          config: {
            subject: 'Your tax return is in preparation',
            body: 'Hello {{client.firstName}}, we have started preparing your tax return. We will reach out if any further information is needed.',
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
  {
    name: 'Return transmitted: notify client',
    description:
      'Notifies the client when their tax return has been transmitted to the tax agency.',
    category: 'TAX_RETURNS',
    definition: {
      trigger: {
        module: 'TAX_RETURNS',
        event: 'tax_return.status_changed',
        timing: 'IMMEDIATE',
      },
      matchMode: 'ALL',
      conditions: [{ field: 'workflowStatus', operator: 'IS', value: 'TRANSMITTED' }],
      actions: [
        {
          id: 'notify-trans',
          type: 'SEND_CLIENT_MESSAGE',
          config: {
            subject: 'Your tax return has been transmitted',
            body: 'Hello {{client.firstName}}, your tax return has been transmitted to the tax agency. We will notify you once agency acknowledgment is received.',
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
  {
    name: 'Filing accepted: notify client',
    description:
      'Notifies the client when their tax return has been officially accepted by the tax agency.',
    category: 'TAX_RETURNS',
    definition: {
      trigger: {
        module: 'TAX_RETURNS',
        event: 'tax_return.status_changed',
        timing: 'IMMEDIATE',
      },
      matchMode: 'ALL',
      conditions: [{ field: 'workflowStatus', operator: 'IS', value: 'ACCEPTED' }],
      actions: [
        {
          id: 'notify-acc',
          type: 'SEND_CLIENT_MESSAGE',
          config: {
            subject: 'Good news: Your tax return has been accepted',
            body: 'Hello {{client.firstName}}, your tax return has been officially accepted by the tax agency. A copy is available in your client portal.',
          },
          delayMinutes: 0,
          dependsOn: null,
        },
      ],
      settings,
    },
  },
];
