import { type ApiRequest, parseInput } from '../client.js';
import { portalMe } from '../clients/client.js';
import {
  ClientServiceSchedules,
  ComplianceTarget,
  FirmServiceScheduleList,
  MyServiceSchedules,
  ReminderNowPreview,
  SendReminderNowRequest,
  SendReminderNowResult,
  ServiceSchedule,
} from './schedules.js';
import { ComplianceDeadline, ComplianceDeadlineId } from './schemas.js';

const uuid = (id: string) => parseInput(ComplianceDeadlineId, id);
const deadline = (id: string) => `/business/compliance/deadlines/${uuid(id)}`;
const put = (body: unknown) => ({ method: 'PUT' as const, body });
const remove = { method: 'DELETE' as const };

/** What `api.compliance` adds for D01, D04 and Send Reminder Now (firmivra-team #91). */
export function complianceSchedules(request: ApiRequest) {
  const firm = '/business/compliance/service-schedules';
  const client = (id: string) => `/business/clients/${uuid(id)}/compliance/schedules`;
  return {
    /** D01: each service with the firm's default schedule. */
    firmSchedules: async (): Promise<FirmServiceScheduleList> =>
      request(FirmServiceScheduleList, firm),
    /** D01: needs the Compliance edit right (403 FORBIDDEN otherwise), as every change here. */
    saveFirmSchedule: async (
      serviceId: string,
      body: ServiceSchedule,
    ): Promise<FirmServiceScheduleList> =>
      request(
        FirmServiceScheduleList,
        `${firm}/${uuid(serviceId)}`,
        put(parseInput(ServiceSchedule, body)),
      ),
    removeFirmSchedule: async (serviceId: string): Promise<FirmServiceScheduleList> =>
      request(FirmServiceScheduleList, `${firm}/${uuid(serviceId)}`, remove),
    /** D01: a client's services, every schedule on file and the one that counts. */
    clientSchedules: async (clientId: string): Promise<ClientServiceSchedules> =>
      request(ClientServiceSchedules, client(clientId)),
    saveClientSchedule: async (
      clientId: string,
      serviceId: string,
      body: ServiceSchedule,
    ): Promise<ClientServiceSchedules> =>
      request(
        ClientServiceSchedules,
        `${client(clientId)}/${uuid(serviceId)}`,
        put(parseInput(ServiceSchedule, body)),
      ),
    /** Removes the schedule staff set; the next source counts again. */
    removeClientSchedule: async (
      clientId: string,
      serviceId: string,
    ): Promise<ClientServiceSchedules> =>
      request(ClientServiceSchedules, `${client(clientId)}/${uuid(serviceId)}`, remove),
    /** D01: the deadline's target date and where it comes from. */
    deadlineTarget: async (id: string): Promise<ComplianceTarget> =>
      request(ComplianceTarget, `${deadline(id)}/target`),
    /** D04: drops the deadline's own reminders; it follows the firm default again. */
    useDefaultReminders: async (id: string): Promise<ComplianceDeadline> =>
      request(ComplianceDeadline, `${deadline(id)}/reminders`, remove),
    /** Send Reminder Now: who gets it, how, and what was sent before. Sends nothing. */
    reminderNowPreview: async (id: string): Promise<ReminderNowPreview> =>
      request(ReminderNowPreview, `${deadline(id)}/reminder-now`),
    sendReminderNow: async (
      id: string,
      body: SendReminderNowRequest,
    ): Promise<SendReminderNowResult> =>
      request(SendReminderNowResult, `${deadline(id)}/reminder-now`, {
        method: 'POST',
        body: parseInput(SendReminderNowRequest, body),
      }),
  };
}

/**
 * `api.mySchedules(firmSlug)` (D01): the signed-in client's preferred schedule for each of their
 * services. The main login changes them; a spouse login reads them (403 FORBIDDEN on a change).
 */
export function createMySchedulesClient(request: ApiRequest, firmSlug: string) {
  const path = () => `${portalMe(firmSlug)}/compliance/schedules`;
  return {
    list: async (): Promise<MyServiceSchedules> => request(MyServiceSchedules, path()),
    save: async (serviceId: string, body: ServiceSchedule): Promise<MyServiceSchedules> =>
      request(
        MyServiceSchedules,
        `${path()}/${uuid(serviceId)}`,
        put(parseInput(ServiceSchedule, body)),
      ),
    remove: async (serviceId: string): Promise<MyServiceSchedules> =>
      request(MyServiceSchedules, `${path()}/${uuid(serviceId)}`, remove),
  };
}
export type MySchedulesClient = ReturnType<typeof createMySchedulesClient>;
