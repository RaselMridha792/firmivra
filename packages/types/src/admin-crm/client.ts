import { type ApiRequest, parseInput, toQuery } from '../client.js';
import {
  BookCrmDemoRequest,
  CreateCrmDemoRequest,
  CreateCrmJourneyRequest,
  CrmConsent,
  CrmDemo,
  CrmDemoAppointment,
  CrmDemoList,
  CrmEnrollment,
  CrmEnrollmentList,
  CrmJourneyDetail,
  CrmJourneyList,
  CrmJourneyVersion,
  EnrollCrmContactRequest,
  SaveCrmConsentRequest,
  SaveCrmJourneyVersionRequest,
  StopCrmEnrollmentRequest,
  UpdateCrmDemoAppointmentRequest,
  UpdateCrmDemoRequest,
  UpdateCrmJourneyRequest,
} from './schemas.js';

const BASE = '/admin/crm';

export function createAdminCrmClient(request: ApiRequest) {
  return {
    // ---------- Consent ----------
    getConsent: async (contactId: string): Promise<CrmConsent> =>
      request(CrmConsent, `${BASE}/contacts/${contactId}/consent`),

    saveConsent: async (contactId: string, body: SaveCrmConsentRequest): Promise<CrmConsent> =>
      request(CrmConsent, `${BASE}/contacts/${contactId}/consent`, {
        method: 'PUT',
        body: parseInput(SaveCrmConsentRequest, body),
      }),

    // ---------- Journeys ----------
    journeys: async (query?: { status?: string }): Promise<CrmJourneyList> =>
      request(CrmJourneyList, `${BASE}/journeys${toQuery(query ?? {})}`),

    createJourney: async (body: CreateCrmJourneyRequest): Promise<CrmJourneyDetail> =>
      request(CrmJourneyDetail, `${BASE}/journeys`, {
        method: 'POST',
        body: parseInput(CreateCrmJourneyRequest, body),
      }),

    journey: async (journeyId: string): Promise<CrmJourneyDetail> =>
      request(CrmJourneyDetail, `${BASE}/journeys/${journeyId}`),

    updateJourney: async (
      journeyId: string,
      body: UpdateCrmJourneyRequest,
    ): Promise<CrmJourneyDetail> =>
      request(CrmJourneyDetail, `${BASE}/journeys/${journeyId}`, {
        method: 'PATCH',
        body: parseInput(UpdateCrmJourneyRequest, body),
      }),

    createVersion: async (
      journeyId: string,
      body: SaveCrmJourneyVersionRequest,
    ): Promise<CrmJourneyVersion> =>
      request(CrmJourneyVersion, `${BASE}/journeys/${journeyId}/versions`, {
        method: 'POST',
        body: parseInput(SaveCrmJourneyVersionRequest, body),
      }),

    updateVersion: async (
      journeyId: string,
      versionId: string,
      body: SaveCrmJourneyVersionRequest,
    ): Promise<CrmJourneyVersion> =>
      request(CrmJourneyVersion, `${BASE}/journeys/${journeyId}/versions/${versionId}`, {
        method: 'PUT',
        body: parseInput(SaveCrmJourneyVersionRequest, body),
      }),

    publishVersion: async (journeyId: string, versionId: string): Promise<CrmJourneyDetail> =>
      request(CrmJourneyDetail, `${BASE}/journeys/${journeyId}/versions/${versionId}/publish`, {
        method: 'POST',
      }),

    // ---------- Enrollments ----------
    enrollments: async (journeyId: string): Promise<CrmEnrollmentList> =>
      request(CrmEnrollmentList, `${BASE}/journeys/${journeyId}/enrollments`),

    enroll: async (journeyId: string, body: EnrollCrmContactRequest): Promise<CrmEnrollment> =>
      request(CrmEnrollmentList.shape.items.element, `${BASE}/journeys/${journeyId}/enrollments`, {
        method: 'POST',
        body: parseInput(EnrollCrmContactRequest, body),
      }),

    stopEnrollment: async (
      enrollmentId: string,
      body: StopCrmEnrollmentRequest,
    ): Promise<CrmEnrollment> =>
      request(CrmEnrollment, `${BASE}/enrollments/${enrollmentId}/stop`, {
        method: 'POST',
        body: parseInput(StopCrmEnrollmentRequest, body),
      }),

    // ---------- Demos ----------
    demos: async (query?: { status?: string }): Promise<CrmDemoList> =>
      request(CrmDemoList, `${BASE}/demos${toQuery(query ?? {})}`),

    createDemo: async (body: CreateCrmDemoRequest): Promise<CrmDemo> =>
      request(CrmDemo, `${BASE}/demos`, {
        method: 'POST',
        body: parseInput(CreateCrmDemoRequest, body),
      }),

    demo: async (requestId: string): Promise<CrmDemo> =>
      request(CrmDemo, `${BASE}/demos/${requestId}`),

    updateDemo: async (requestId: string, body: UpdateCrmDemoRequest): Promise<CrmDemo> =>
      request(CrmDemo, `${BASE}/demos/${requestId}`, {
        method: 'PATCH',
        body: parseInput(UpdateCrmDemoRequest, body),
      }),

    bookDemo: async (requestId: string, body: BookCrmDemoRequest): Promise<CrmDemo> =>
      request(CrmDemo, `${BASE}/demos/${requestId}/appointments`, {
        method: 'POST',
        body: parseInput(BookCrmDemoRequest, body),
      }),

    updateAppointment: async (
      appointmentId: string,
      body: UpdateCrmDemoAppointmentRequest,
    ): Promise<CrmDemoAppointment> =>
      request(CrmDemoAppointment, `${BASE}/demos/appointments/${appointmentId}`, {
        method: 'PATCH',
        body: parseInput(UpdateCrmDemoAppointmentRequest, body),
      }),
  };
}

export type AdminCrmClient = ReturnType<typeof createAdminCrmClient>;
