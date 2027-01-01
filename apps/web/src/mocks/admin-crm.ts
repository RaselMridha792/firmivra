import {
  type AdminCrmClient,
  type BookCrmDemoRequest,
  type CreateCrmDemoRequest,
  type CreateCrmJourneyRequest,
  type CrmConsent,
  type CrmDemo,
  type CrmDemoAppointment,
  type CrmDemoList,
  type CrmEnrollment,
  type CrmEnrollmentList,
  type CrmJourneyDetail,
  type CrmJourneyList,
  type CrmJourneyVersion,
  type EnrollCrmContactRequest,
  type SaveCrmConsentRequest,
  type SaveCrmJourneyVersionRequest,
  type StopCrmEnrollmentRequest,
  type UpdateCrmDemoAppointmentRequest,
  type UpdateCrmDemoRequest,
  type UpdateCrmJourneyRequest,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';

type CrmStore = {
  consents: Map<string, CrmConsent>;
  journeys: Map<string, CrmJourneyDetail>;
  enrollments: Map<string, CrmEnrollment[]>;
  demos: Map<string, CrmDemo>;
};

let crmStore: CrmStore | undefined;

function getStore(): CrmStore {
  if (!crmStore) {
    const j1Id = '01936c50-0001-7000-8000-000000000001';
    const v1Id = '01936c50-0002-7000-8000-000000000002';
    const c1Id = '01936c50-0003-7000-8000-000000000003';
    const d1Id = '01936c50-0004-7000-8000-000000000004';

    crmStore = {
      consents: new Map([
        [
          c1Id,
          {
            contactId: c1Id,
            consented: true,
            consentedAt: '2026-11-20T10:00:00Z',
            consentSource: 'website_form',
            suppressed: false,
            suppressedAt: null,
            suppressionReason: null,
            updatedAt: '2026-11-20T10:00:00Z',
          },
        ],
      ]),
      journeys: new Map([
        [
          j1Id,
          {
            id: j1Id,
            name: 'New Accounting Lead Welcome Series',
            description:
              'Automated 3-step email nurture sequence for new inbound tax practice leads.',
            status: 'ACTIVE',
            currentVersionId: v1Id,
            activeEnrollments: 1,
            createdAt: '2026-11-15T09:00:00Z',
            updatedAt: '2026-11-18T14:30:00Z',
            versions: [
              {
                id: v1Id,
                journeyId: j1Id,
                version: 1,
                steps: [
                  {
                    delayDays: 0,
                    channel: 'EMAIL',
                    templateId: '01936c50-0010-7000-8000-000000000010',
                  },
                  {
                    delayDays: 3,
                    channel: 'EMAIL',
                    templateId: '01936c50-0011-7000-8000-000000000011',
                  },
                  {
                    delayDays: 7,
                    channel: 'EMAIL',
                    templateId: '01936c50-0012-7000-8000-000000000012',
                  },
                ],
                publishedAt: '2026-11-18T14:30:00Z',
                createdAt: '2026-11-15T09:00:00Z',
              },
            ],
          },
        ],
      ]),
      enrollments: new Map([
        [
          j1Id,
          [
            {
              id: '01936c50-0020-7000-8000-000000000020',
              journeyId: j1Id,
              versionId: v1Id,
              version: 1,
              contact: {
                id: c1Id,
                name: 'Alex Morgan',
                email: 'alex.morgan@example.test',
              },
              status: 'ACTIVE',
              enrolledAt: '2026-11-22T11:00:00Z',
              completedAt: null,
              stoppedAt: null,
              stopReason: null,
              steps: [
                {
                  stepIndex: 0,
                  status: 'SENT',
                  scheduledAt: '2026-11-22T11:00:00Z',
                  sentAt: '2026-11-22T11:00:05Z',
                  retryCount: 0,
                },
                {
                  stepIndex: 1,
                  status: 'PENDING',
                  scheduledAt: '2026-11-25T11:00:00Z',
                  sentAt: null,
                  retryCount: 0,
                },
              ],
            },
          ],
        ],
      ]),
      demos: new Map([
        [
          d1Id,
          {
            id: d1Id,
            contact: {
              id: c1Id,
              name: 'Alex Morgan',
              email: 'alex.morgan@example.test',
            },
            opportunityId: null,
            status: 'PENDING',
            topic: 'Tax Return Workflow & E-Sign Demo',
            preferredTime: 'Next Tuesday morning EST',
            notes: 'Interested in replacing Drake Tax and DocuSign with unified platform.',
            appointments: [],
            createdAt: '2026-11-24T16:00:00Z',
          },
        ],
      ]),
    };
  }
  return crmStore;
}

export function createAdminCrmMock(): AdminCrmClient {
  return {
    getConsent: async (contactId: string): Promise<CrmConsent> => {
      await mockDelay();
      const s = getStore();
      const existing = s.consents.get(contactId);
      if (existing) return existing;
      return {
        contactId,
        consented: false,
        consentedAt: null,
        consentSource: null,
        suppressed: false,
        suppressedAt: null,
        suppressionReason: null,
        updatedAt: null,
      };
    },

    saveConsent: async (contactId: string, body: SaveCrmConsentRequest): Promise<CrmConsent> => {
      await mockDelay();
      const s = getStore();
      const now = new Date().toISOString();
      const saved: CrmConsent = {
        contactId,
        consented: body.consented,
        consentedAt: body.consented ? now : null,
        consentSource: body.consentSource ?? null,
        suppressed: body.suppressed,
        suppressedAt: body.suppressed ? now : null,
        suppressionReason: body.suppressionReason ?? null,
        updatedAt: now,
      };
      s.consents.set(contactId, saved);
      return saved;
    },

    journeys: async (): Promise<CrmJourneyList> => {
      await mockDelay();
      const s = getStore();
      return {
        items: Array.from(s.journeys.values()).map(
          ({ versions: _versions, ...journey }) => journey,
        ),
      };
    },

    createJourney: async (body: CreateCrmJourneyRequest): Promise<CrmJourneyDetail> => {
      await mockDelay();
      const s = getStore();
      const now = new Date().toISOString();
      const id = `01936c50-${String(s.journeys.size + 10).padStart(4, '0')}-7000-8000-000000000000`;
      const detail: CrmJourneyDetail = {
        id,
        name: body.name,
        description: body.description ?? null,
        status: 'DRAFT',
        currentVersionId: null,
        activeEnrollments: 0,
        createdAt: now,
        updatedAt: now,
        versions: [],
      };
      s.journeys.set(id, detail);
      return detail;
    },

    journey: async (journeyId: string): Promise<CrmJourneyDetail> => {
      await mockDelay();
      const s = getStore();
      const found = s.journeys.get(journeyId);
      if (!found) throw new Error('Journey not found');
      return found;
    },

    updateJourney: async (
      journeyId: string,
      body: UpdateCrmJourneyRequest,
    ): Promise<CrmJourneyDetail> => {
      await mockDelay();
      const s = getStore();
      const found = s.journeys.get(journeyId);
      if (!found) throw new Error('Journey not found');
      const updated: CrmJourneyDetail = {
        ...found,
        ...(body.name ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.status ? { status: body.status } : {}),
        updatedAt: new Date().toISOString(),
      };
      s.journeys.set(journeyId, updated);
      return updated;
    },

    createVersion: async (
      journeyId: string,
      body: SaveCrmJourneyVersionRequest,
    ): Promise<CrmJourneyVersion> => {
      await mockDelay();
      const s = getStore();
      const found = s.journeys.get(journeyId);
      if (!found) throw new Error('Journey not found');
      const versionNum = found.versions.length + 1;
      const vId = `01936c50-v${versionNum}-${String(journeyId.slice(-12))}`;
      const newV: CrmJourneyVersion = {
        id: vId,
        journeyId,
        version: versionNum,
        steps: body.steps,
        publishedAt: null,
        createdAt: new Date().toISOString(),
      };
      found.versions.push(newV);
      return newV;
    },

    updateVersion: async (
      journeyId: string,
      versionId: string,
      body: SaveCrmJourneyVersionRequest,
    ): Promise<CrmJourneyVersion> => {
      await mockDelay();
      const s = getStore();
      const found = s.journeys.get(journeyId);
      if (!found) throw new Error('Journey not found');
      const idx = found.versions.findIndex((v) => v.id === versionId);
      if (idx === -1) throw new Error('Version not found');
      found.versions[idx] = {
        ...found.versions[idx]!,
        steps: body.steps,
      };
      return found.versions[idx]!;
    },

    publishVersion: async (journeyId: string, versionId: string): Promise<CrmJourneyDetail> => {
      await mockDelay();
      const s = getStore();
      const found = s.journeys.get(journeyId);
      if (!found) throw new Error('Journey not found');
      const idx = found.versions.findIndex((v) => v.id === versionId);
      if (idx === -1) throw new Error('Version not found');
      const now = new Date().toISOString();
      found.versions[idx]!.publishedAt = now;
      found.currentVersionId = versionId;
      found.status = 'ACTIVE';
      found.updatedAt = now;
      return found;
    },

    enrollments: async (journeyId: string): Promise<CrmEnrollmentList> => {
      await mockDelay();
      const s = getStore();
      return { items: s.enrollments.get(journeyId) ?? [] };
    },

    enroll: async (journeyId: string, body: EnrollCrmContactRequest): Promise<CrmEnrollment> => {
      await mockDelay();
      const s = getStore();
      const found = s.journeys.get(journeyId);
      if (!found || !found.currentVersionId)
        throw new Error('Cannot enroll in unpublished journey');
      const list = s.enrollments.get(journeyId) ?? [];
      const newEnrollment: CrmEnrollment = {
        id: `01936c50-enr-${String(list.length + 1)}`,
        journeyId,
        versionId: found.currentVersionId,
        version: 1,
        contact: {
          id: body.contactId,
          name: 'New Enrolled Contact',
          email: 'contact@example.test',
        },
        status: 'ACTIVE',
        enrolledAt: new Date().toISOString(),
        completedAt: null,
        stoppedAt: null,
        stopReason: null,
        steps: [
          {
            stepIndex: 0,
            status: 'PENDING',
            scheduledAt: new Date().toISOString(),
            sentAt: null,
            retryCount: 0,
          },
        ],
      };
      list.push(newEnrollment);
      s.enrollments.set(journeyId, list);
      found.activeEnrollments = list.filter((e) => e.status === 'ACTIVE').length;
      return newEnrollment;
    },

    stopEnrollment: async (
      enrollmentId: string,
      body: StopCrmEnrollmentRequest,
    ): Promise<CrmEnrollment> => {
      await mockDelay();
      const s = getStore();
      for (const [jId, list] of s.enrollments.entries()) {
        const found = list.find((e) => e.id === enrollmentId);
        if (found) {
          found.status = 'STOPPED';
          found.stoppedAt = new Date().toISOString();
          found.stopReason = body.reason;
          const journey = s.journeys.get(jId);
          if (journey) {
            journey.activeEnrollments = list.filter((e) => e.status === 'ACTIVE').length;
          }
          return found;
        }
      }
      throw new Error('Enrollment not found');
    },

    demos: async (): Promise<CrmDemoList> => {
      await mockDelay();
      const s = getStore();
      return { items: Array.from(s.demos.values()) };
    },

    createDemo: async (body: CreateCrmDemoRequest): Promise<CrmDemo> => {
      await mockDelay();
      const s = getStore();
      const now = new Date().toISOString();
      const id = `01936c50-demo-${String(s.demos.size + 1)}`;
      const demo: CrmDemo = {
        id,
        contact: {
          id: body.contactId,
          name: 'Prospective Firm Owner',
          email: 'prospect@taxcpa.test',
        },
        opportunityId: null,
        status: 'PENDING',
        topic: body.topic ?? null,
        preferredTime: body.preferredTime ?? null,
        notes: body.notes ?? null,
        appointments: [],
        createdAt: now,
      };
      s.demos.set(id, demo);
      return demo;
    },

    demo: async (requestId: string): Promise<CrmDemo> => {
      await mockDelay();
      const s = getStore();
      const found = s.demos.get(requestId);
      if (!found) throw new Error('Demo request not found');
      return found;
    },

    updateDemo: async (requestId: string, body: UpdateCrmDemoRequest): Promise<CrmDemo> => {
      await mockDelay();
      const s = getStore();
      const found = s.demos.get(requestId);
      if (!found) throw new Error('Demo request not found');
      const updated: CrmDemo = {
        ...found,
        ...(body.status ? { status: body.status } : {}),
        ...(body.topic !== undefined ? { topic: body.topic } : {}),
        ...(body.preferredTime !== undefined ? { preferredTime: body.preferredTime } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      };
      s.demos.set(requestId, updated);
      return updated;
    },

    bookDemo: async (requestId: string, body: BookCrmDemoRequest): Promise<CrmDemo> => {
      await mockDelay();
      const s = getStore();
      const found = s.demos.get(requestId);
      if (!found) throw new Error('Demo request not found');
      const appt: CrmDemoAppointment = {
        id: `01936c50-appt-${requestId.slice(-6)}`,
        requestId,
        scheduledAt: body.scheduledAt,
        durationMinutes: body.durationMinutes ?? 30,
        videoLink: body.videoLink ?? 'https://meet.google.com/sample-demo-link',
        status: 'SCHEDULED',
        notes: body.notes ?? null,
        followUpId: null,
      };
      found.appointments = [appt, ...found.appointments];
      found.status = 'SCHEDULED';
      return found;
    },

    updateAppointment: async (
      appointmentId: string,
      body: UpdateCrmDemoAppointmentRequest,
    ): Promise<CrmDemoAppointment> => {
      await mockDelay();
      const s = getStore();
      for (const demo of s.demos.values()) {
        const idx = demo.appointments.findIndex((a) => a.id === appointmentId);
        if (idx !== -1) {
          const current = demo.appointments[idx]!;
          const updated: CrmDemoAppointment = {
            ...current,
            ...(body.scheduledAt ? { scheduledAt: body.scheduledAt } : {}),
            ...(body.durationMinutes ? { durationMinutes: body.durationMinutes } : {}),
            ...(body.videoLink !== undefined ? { videoLink: body.videoLink } : {}),
            ...(body.status ? { status: body.status } : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
          };
          demo.appointments[idx] = updated;
          if (body.status === 'COMPLETED') demo.status = 'COMPLETED';
          if (body.status === 'CANCELLED') demo.status = 'CANCELLED';
          if (body.status === 'NO_SHOW') demo.status = 'NO_SHOW';
          return updated;
        }
      }
      throw new Error('Appointment not found');
    },
  };
}
