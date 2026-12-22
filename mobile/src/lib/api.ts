import { credentials } from './storage';
import type { Part2Consent, Part2ConsentDraft, Part2Overview } from './part2';
import type { EuErxSendBody, EuErxSent, EuErxStatus, Part2EntryRows, Part2Table } from './entryActions';
import type { SavedCard } from './savedCards';
import type { CardReader, ReaderPaymentStatus } from './cardReader';
import type { RedeemResponse } from './socialSignIn';
import type { DirectoryAnswer } from './directory';
import type { PortalProfile } from './profile';
import type { SickNote, SickNoteRequest } from './sickNotes';
import type { FormField } from './forms';
import { documentPath, type DocRef } from './documents';
import type { StaffWaitlistEntry } from './waitlist';
import type { DiaryEntry, DiaryPage, FoodHit } from './foodDiary';
import type { CancellationFee } from './agenda';
import type { DeletionSummary } from './accountDeletion';
import type {
  InvoicePayments, InvoicePaymentSummary, ManualPaymentInput, PaymentRow, StaffInvoice,
} from './payments';

/**
 * Client for the AureonCare API.
 *
 * The one thing worth understanding here is the credential. A patient can be
 * signed in two ways — a portal session token, or a staff-issued JWT against a
 * users row whose role is 'patient' — and the server resolves both to the same
 * actor (backend/middleware/messagingAuth.js). So messaging and the other
 * shared routes take whichever token this device holds, on the same
 * `Authorization: Bearer` header. Only /patient-portal/* is portal-only, which
 * is why `portalOnly` exists below rather than a second client.
 */

export type Credential =
  | { kind: 'staff'; token: string }
  | { kind: 'portal'; token: string; patientId: string };

/**
 * Why a credential stopped working. The two cases read identically to the
 * client — both are a 401 — but they mean opposite things to the person
 * holding the phone, so the sign-in screen is told which one happened.
 */
export type UnauthorizedReason = 'rejected' | 'timed-out';

/** A free time from `GET /patient-portal/:pid/appointment-slots` (practice wall clock, no zone). */
export interface RescheduleSlot {
  startTime: string;
  endTime: string;
  available: boolean;
}


export class ApiError extends Error {
  readonly status: number;
  /**
   * The parsed error body, when there was one.
   *
   * Several backend refusals are not merely "no" — they say what to do next.
   * `{ mfaRequired: true }` asks for a second factor, `{ sessionTimedOut: true }`
   * distinguishes an idle sign-out from a revoked token. Dropping the body and
   * keeping only `error` would turn all of those into the same dead end.
   */
  readonly body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }

  private flag(key: string): boolean {
    return this.body[key] === true;
  }

  /** The password was right; the authenticator code is missing or wrong. */
  get mfaRequired(): boolean {
    return this.flag('mfaRequired');
  }

  /** The practice requires a second factor and this account has not set one up. */
  get mfaEnrolmentRequired(): boolean {
    return this.flag('mfaEnrolmentRequired');
  }

  /** After Google/Microsoft sign-in with 2FA on: a 10-minute ticket for the code step. */
  get mfaTicket(): string | null {
    return typeof this.body.mfaTicket === 'string' ? this.body.mfaTicket : null;
  }

  /** With mfaEnrolmentRequired: a 10-minute ticket that can only set up 2FA for this account. */
  get enrolmentToken(): string | null {
    return typeof this.body.enrolmentToken === 'string' ? this.body.enrolmentToken : null;
  }

  /** Signed out for inactivity, not because the credential was revoked. */
  get sessionTimedOut(): boolean {
    return this.flag('sessionTimedOut');
  }

  /**
   * The password was right, but this account belongs in the patient portal.
   *
   * `/auth/login` refuses a `patient` row with no staff membership, so the
   * credentials are correct and the caller should try the portal instead.
   * It arrives as a 403, which is why it has to be named: a 403 otherwise
   * means "stop", and treating it that way told patients their correct
   * password was wrong.
   */
  get patientAccount(): boolean {
    return this.flag('patientAccount');
  }

  /** The request never got an answer: no network, or the server timed out. */
  get offline(): boolean {
    return this.status === 0;
  }
}

/** Long enough for a slow mobile network, short enough that a dead one is reported. */
export const REQUEST_TIMEOUT_MS = 30_000;

// ── Shapes returned by the backend ──────────────────────────────────────────

// The role set and what each role may do live in ./permissions, next to the
// matrix the web app uses, rather than here.
export type { Role } from './permissions';
import type { Role } from './permissions';

export interface Account {
  id: string;
  email: string;
  role: Role;
  firstName?: string;
  lastName?: string;
  specialty?: string;
  mrn?: string;
  /** Which practice this account belongs to. Added by the SEC-05 tenant cutover. */
  practiceId?: string | null;
}

export interface Participant {
  kind: 'user' | 'patient';
  participantId: string;
  displayName: string;
}

export interface Thread {
  id: string;
  subject: string;
  threadType: 'care_team' | 'patient';
  patientId: string | null;
  patientName: string | null;
  patientMrn: string | null;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'open' | 'closed';
  messageCount: number;
  unreadCount: number;
  lastMessageAt: string;
  participants: Participant[];
}

export interface MessageAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface Filing {
  destination: 'patient_records' | 'forms_requested' | 'conversation';
  id: string | null;
}

export interface Message {
  id: string;
  threadId: string;
  senderKind: 'user' | 'patient' | 'system';
  senderId: string | null;
  senderName: string;
  messageType: 'message' | 'system';
  body: string | null;
  undecryptable: boolean;
  sentAt: string;
  deletedAt: string | null;
  attachments: MessageAttachment[];
  filings: Filing[];
}

export interface Recipient {
  kind: 'user' | 'patient';
  id: string;
  displayName: string;
  email?: string;
  role?: string;
  specialty?: string;
  mrn?: string;
}

export interface PendingReview {
  id: string;
  patient_id: string;
  title: string;
  record_date: string;
  created_at: string;
  patient_name: string | null;
  patient_mrn: string | null;
  attachments: { messageAttachmentId?: string; originalName?: string }[];
}

/**
 * Rows below are returned as `SELECT *` by their routes, so the field names
 * are the database columns — snake_case, not camelCase like `Account`. They
 * are typed as they actually arrive rather than being renamed in flight, so a
 * reader can match a screen against the SQL that feeds it.
 */

export interface ProviderRef {
  id: string | null;
  first_name: string | null;
  last_name: string | null;
  specialty?: string | null;
}

export interface Appointment {
  id: string;
  patient_id: string;
  provider_id: string | null;
  appointment_type: string | null;
  status: string;
  start_time: string;
  end_time: string;
  duration_minutes: number | null;
  reason: string | null;
  notes: string | null;
  meeting_url?: string | null;
  /** 'whatsapp' when the patient confirmed or cancelled from a WhatsApp button. */
  responded_via?: string | null;
  /** The site; null means the practice's primary site. */
  location_id?: string | null;
  provider?: ProviderRef | null;
  /** Joined in by GET /appointments — absent from the portal's own list. */
  patient?: string | null;
  doctor?: string | null;
}

export interface MedicalRecord {
  id: string;
  patient_id: string;
  record_type: string;
  record_date: string;
  title: string | null;
  description: string | null;
  attachments: { messageAttachmentId?: string; originalName?: string; classification?: string }[] | null;
  /** Present once migration 060 has run. */
  source?: 'manual' | 'secure_message';
  review_status?: 'pending_review' | 'accepted' | 'rejected' | null;
  provider?: ProviderRef | null;
}

export interface PatientRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  mrn: string | null;
  email: string | null;
  phone: string | null;
  dob?: string | null;
  date_of_birth?: string | null;
  allergies?: string | null;
  blood_type?: string | null;
  current_medications?: string | null;
}

export interface Prescription {
  id: string;
  patient_id: string;
  medication_name: string | null;
  generic_name?: string | null;
  brand_name?: string | null;
  dosage: string | null;
  frequency: string | null;
  status: string | null;
  prescribed_date: string | null;
  refills: number | null;
  provider_name?: string | null;
  /** Set once sent to a European national e-prescription service. */
  erx_reference?: string | null;
  erx_status?: string | null;
}

export interface Diagnosis {
  id: string | number;
  patient_id: string;
  diagnosis_code: string | null;
  diagnosis_name: string;
  severity: string | null;
  status: string | null;
  diagnosed_date: string | null;
}

export interface Claim {
  id: string;
  claim_number: string;
  payer: string | null;
  service_date: string;
  amount: string | number | null;
  status: string;
  patient_id: string | null;
}

export interface LabOrder {
  id: string;
  order_number: string | null;
  order_type: string | null;
  priority: string | null;
  status: string | null;
  patient_id: string;
  created_at: string;
}

/**
 * Rows from the routes added since the mobile app was first built. These
 * routes camelCase their output in the handler (`toCamelCase` at the top of
 * each file), unlike the older `SELECT *` ones above — so the casing below is
 * inconsistent on purpose: it is what each endpoint actually sends.
 */

export interface Location {
  id: string;
  name: string;
  locationType: string | null;
  addressLine1: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  isPrimary: boolean;
  isActive: boolean;
}

/**
 * The five states a camp moves through, from `CAMP_STATUSES` in
 * backend/services/camps.js. The transition map there is deliberately sparse —
 * draft → published → in_progress → closed → archived, with no way back —
 * because reopening a closed camp would let its frozen counts and its sponsor
 * report disagree.
 */
export type CampStatus = 'draft' | 'published' | 'in_progress' | 'closed' | 'archived';

export interface Camp {
  id: string;
  name: string;
  description: string | null;
  status: CampStatus;
  startsAt: string;
  endsAt: string;
  locationId: string | null;
  locationName?: string | null;
  capacity: number | null;
  isFree: boolean;
  sponsorName: string | null;
  /** Derived in the list query, so absent from GET /camps/:id. */
  registrationCount?: number;
  staffCount?: number;
  serviceCount?: number;
}

export interface CampStation {
  id: string;
  name: string;
  stepOrder: number;
  isClinical: boolean;
  isActive: boolean;
  queued: number;
  inProgress: number;
  completed: number;
  longestWaitSeconds: number | null;
}

export interface CampRegistration {
  id: string;
  campId: string;
  tokenNo: number;
  fullName: string;
  phone: string | null;
  email: string | null;
  ageYears: number | null;
  dateOfBirth: string | null;
  gender: string | null;
  status: string;
  consentGivenAt: string | null;
  patientId: string | null;
  createdAt: string;
}

export interface StationVisit {
  id: string;
  registrationId: string;
  stationId: string;
  status: 'queued' | 'in_progress' | 'completed';
  queuedAt: string;
  tokenNo: number;
  fullName: string;
  ageYears: number | null;
  gender: string | null;
  consentGivenAt: string | null;
  patientId: string | null;
}

export interface FormSubmission {
  id: string;
  template_id: string | null;
  template_name: string | null;
  status: string;
  source?: 'manual' | 'secure_message' | null;
  document_attachment_id?: string | null;
  document_name?: string | null;
  document_action?: 'acknowledge' | 'sign' | null;
  patient_id?: string | null;
  patient_name?: string | null;
  mrn?: string | null;
  created_at: string;
  submitted_at: string | null;
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  priority: 'High' | 'Medium' | 'Low' | string;
  status: string;
  dueDate: string | null;
  createdAt: string;
}

/** `SELECT *` from `notifications`, so snake_case. */
export interface Notification {
  id: string;
  user_id: string | null;
  type: string | null;
  message: string;
  read: boolean;
  created_at: string;
}

/**
 * One practice this account works at.
 *
 * Since the memberships migration a person can belong to several, with a
 * *different role in each* — a nurse at one practice and an admin at another.
 * That is why switching practices is not a filter: it re-issues the session
 * and can change which shell the app renders.
 */
export interface Membership {
  practiceId: string;
  name: string;
  role: Role;
  isDefault: boolean;
  active: boolean;
}

export interface PortalProvider {
  id: string;
  first_name: string | null;
  last_name: string | null;
  specialty: string | null;
}

/** Specialty-gated portal features; see ApiClient.portalFeatures. */
export interface PortalFeatures {
  groupClasses: boolean;
  mealPlans: boolean;
  foodDiary: boolean;
  /** The patient has 42 CFR Part 2 records: the Privacy screen (consents, disclosures) applies. */
  part2: boolean;
}

export const NO_PORTAL_FEATURES: Readonly<PortalFeatures> = Object.freeze({
  groupClasses: false,
  mealPlans: false,
  foodDiary: false,
  part2: false,
});

/** Phone-call outcomes the app records (a call-back needs a date, so it stays on the web). */
export type RecallCallOutcome = 'booked' | 'no_answer' | 'left_message' | 'declined';

export interface Recall {
  id: string;
  patient_id: string;
  label: string;
  due_date: string;
  status: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  contact_count: number | null;
  last_contacted_at: string | null;
  overdue?: boolean;
}

export interface GroupSession {
  id: string;
  title: string;
  appointmentType: string | null;
  providerName: string | null;
  startTime: string;
  endTime: string;
  capacity: number;
  spotsLeft: number;
  allowWaitlist: boolean;
  /** booked | waitlisted | attended | no_show | cancelled, or null when not signed up. */
  myStatus: string | null;
  myWaitlistPosition: number | null;
}

export interface MealPlanItem {
  id: string;
  meal: string;
  /** 0 means every day of the plan. */
  day_number: number;
  name: string;
  quantity_g: number | string | null;
  serving_note: string | null;
  kcal: number | string | null;
  notes: string | null;
}

export interface SharedMealPlan {
  plan: {
    id: string;
    title: string;
    goal: string | null;
    days: number;
    start_date: string | null;
    end_date: string | null;
    target_kcal: number | string | null;
    notes: string | null;
  };
  items: MealPlanItem[];
  summary?: { average?: Record<string, number> };
}

export interface PatientInvoice {
  id: string;
  invoiceNumber: string | null;
  status: string | null;
  issueDate: string | null;
  dueDate: string | null;
  totalAmount: number | string | null;
  amountPaid: number | string | null;
  balanceDue: number | string | null;
}

export interface PatientInvoices {
  invoices: PatientInvoice[];
  /** The practice can take a card payment through the portal. */
  cardPayments: boolean;
  currency?: string | null;
}

export interface AppointmentType {
  id: string;
  name: string;
  durationMinutes: number | null;
  description: string | null;
  isActive: boolean;
}

export interface WaitlistEntry {
  id: string;
  providerId: string | null;
  preferredDate: string;
  preferredTimeStart: string | null;
  preferredTimeEnd: string | null;
  appointmentType: string | null;
  reason: string | null;
  status: string;
  providerFirstName?: string | null;
  providerLastName?: string | null;
}

export interface MfaStatus {
  enabled: boolean;
  enrolledAt: string | null;
  backupCodesRemaining: number;
  requiredByPractice: boolean;
  sessionIdleMinutes: number | null;
}

export interface MfaEnrolment {
  base32: string;
  otpauthUrl?: string;
  qr?: string;
  note?: string;
}

/**
 * Why this account is seeing errors everywhere.
 *
 * A staff account only works if it resolves to a provisioned tenant schema.
 * When it does not, every clinical route 500s identically and the app looks
 * broken rather than misconfigured — so this is read once after sign-in and
 * surfaced as one explanation instead of eight empty screens.
 */
export interface TenantStatus {
  healthy: boolean;
  resolvedSchema: string | null;
  practiceId: string | null;
  practiceName: string | null;
  tenantStatus: string | null;
  schemaExists: boolean;
  tableCount: number;
  templateTableCount: number;
  /** Null when everything resolves; otherwise one sentence naming the cause. */
  problem: string | null;
}

/** What the sender wants done with an attachment; mirrors messageDocumentFiling.js. */
export type Disposition = 'records' | 'form_request' | 'none';

/** An attachment the server's security scan held for review or refused. */
export interface ScanNotice {
  fileName: string;
  message: string;
}

export interface OutgoingAttachment {
  fileName: string;
  mimeType: string;
  contentBase64: string;
  disposition?: Disposition;
  documentAction?: 'acknowledge' | 'sign';
}

// ── Client ──────────────────────────────────────────────────────────────────

export class ApiClient {
  private baseUrl: string;
  private credential: Credential | null;
  /**
   * Called when the server rejects this client's credential.
   *
   * Tokens do not only expire — since SEC-09 the backend can revoke one, and a
   * portal session lapses after 24h. Without this the app would sit in a
   * signed-in state where every screen quietly fails; the session layer wires
   * it to sign-out so the person is returned to a login they can act on.
   */
  private onUnauthorized: ((reason: UnauthorizedReason) => void) | null = null;

  constructor(baseUrl: string, credential: Credential | null = null) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.credential = credential;
  }

  setUnauthorizedHandler(handler: ((reason: UnauthorizedReason) => void) | null): void {
    this.onUnauthorized = handler;
  }

  setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/$/, '');
  }

  setCredential(credential: Credential | null): void {
    this.credential = credential;
  }

  get actorIsPortal(): boolean {
    return this.credential?.kind === 'portal';
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    // X-AureonCare-Client: the server issues this app no cookies and does not apply the
    // browser CSRF check to it (it authenticates with the Bearer token below).
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-AureonCare-Client': 'mobile', ...extra };
    if (this.credential) headers['Authorization'] = `Bearer ${this.credential.token}`;
    return headers;
  }

  /**
   * fetch with a deadline, and a network failure turned into a sentence.
   *
   * React Native's fetch has no timeout of its own, so a request into a dead
   * Wi-Fi hangs a spinner indefinitely, and its failure is a bare
   * `TypeError: Network request failed`, which is what screens used to print.
   * Both now come back as an ApiError with status 0 that says what happened.
   */
  private async send(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      // No cookies: the Bearer token is the session. A cookie left in the phone's jar
      // outlived sign-out and made the next sign-in fail its CSRF check.
      return await fetch(`${this.baseUrl}/api${path}`, { credentials: 'omit', ...init, signal: controller.signal });
    } catch {
      throw new ApiError(
        0,
        controller.signal.aborted
          ? 'The server took too long to answer. Check your connection and try again.'
          : 'You appear to be offline, or the server cannot be reached. Check your connection and try again.'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.send(path, {
      ...init,
      headers: this.headers(init.headers as Record<string, string> | undefined),
    });

    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as
        | (Record<string, unknown> & { error?: string; message?: string })
        | null;
      // Only a credentialled request can have its credential rejected; a 401
      // from a login attempt is a wrong password, not a dead session.
      if (response.status === 401 && this.credential) {
        this.onUnauthorized?.(detail?.sessionTimedOut === true ? 'timed-out' : 'rejected');
      }
      throw new ApiError(
        response.status,
        detail?.error ?? detail?.message ?? `Request failed (${response.status})`,
        detail ?? {}
      );
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  /** Raw bytes (attachment downloads), which are not JSON. */
  private async requestBlob(path: string): Promise<Blob> {
    const response = await this.send(path, { headers: this.headers() });
    if (!response.ok) {
      if (response.status === 401 && this.credential) this.onUnauthorized?.('rejected');
      throw new ApiError(response.status, `Download failed (${response.status})`);
    }
    return response.blob();
  }

  // ── Files (downloaded by the viewer, not parsed here) ───────────────────

  /**
   * A URL and headers for a file download with this session's credential,
   * for expo-file-system to fetch straight to disk (src/lib/viewer.ts).
   */
  fileSource(path: string): { url: string; headers: Record<string, string> } {
    const headers = this.headers();
    delete headers['Content-Type'];
    return { url: `${this.baseUrl}/api${path}`, headers };
  }

  /**
   * Where to download a document (PDF or filed attachment). A portal session
   * goes through /patient-portal; a staff JWT through the staff routes.
   */
  documentSource(doc: DocRef, patientId?: string | null): { url: string; headers: Record<string, string> } {
    return this.fileSource(documentPath(doc, { portal: this.credential?.kind === 'portal', patientId }));
  }

  // ── Auth ──────────────────────────────────────────────────────────────────

  /**
   * Staff sign-in. The response's `user.role` is what decides which shell the
   * app renders — the app never asks the person which kind of user they are.
   */
  /** 2FA set-up during sign-in: the ticket from the refused sign-in, not a session. */
  async mfaSetupAtSignIn(enrolmentToken: string): Promise<{ base32: string; otpauthUrl: string; qrDataUrl: string | null }> {
    return this.request('/auth/mfa/setup-at-sign-in', { method: 'POST', body: JSON.stringify({ enrolmentToken }) });
  }

  /** Finish 2FA set-up at sign-in: returns the session and the recovery codes (shown once). */
  async mfaFinishSetupAtSignIn(enrolmentToken: string, code: string): Promise<{ token: string; user: Account; backupCodes: string[] }> {
    return this.request('/auth/mfa/setup-at-sign-in/verify', { method: 'POST', body: JSON.stringify({ enrolmentToken, code }) });
  }

  /** The code step after Google/Microsoft sign-in (the provider's one-time code is spent). */
  async mfaCodeAtSignIn(mfaTicket: string, code: string): Promise<{ token: string; user: Account }> {
    return this.request('/auth/mfa/code-at-sign-in', { method: 'POST', body: JSON.stringify({ mfaTicket, code }) });
  }

  async signInStaff(
    email: string,
    password: string,
    mfaCode?: string
  ): Promise<{ token: string; user: Account }> {
    return this.request('/auth/login', {
      method: 'POST',
      // Omitted rather than sent empty: the backend branches on the key being
      // absent to decide whether to challenge or to reject a wrong code.
      body: JSON.stringify(mfaCode ? { email, password, mfaCode } : { email, password }),
    });
  }

  /**
   * Google / Microsoft: redeem the one-time code the server put on the app link, with the
   * PKCE verifier only this app knows (src/lib/socialSignIn.ts). The answer is the same as
   * the web sign-in's: a staff session, or — for a patient — their portal session.
   * (The old /auth/social-login took a provider token minted on the device; it is switched
   * off on production servers, SEC-20.)
   */
  async redeemMobileOAuth(code: string, codeVerifier: string): Promise<RedeemResponse> {
    return this.request('/auth/mobile/oauth/redeem', {
      method: 'POST',
      body: JSON.stringify({ code, code_verifier: codeVerifier }),
    });
  }

  /** Patient portal sign-in — a different table and a different token shape. */
  async signInPortal(
    email: string,
    password: string
  ): Promise<{ patient: Account & { id: string }; sessionToken: string; expiresAt: string }> {
    return this.request('/patient-portal/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  }

  // ── Messaging ─────────────────────────────────────────────────────────────

  listThreads(params: { status?: string; q?: string } = {}): Promise<Thread[]> {
    const query = new URLSearchParams();
    if (params.status && params.status !== 'all') query.set('status', params.status);
    if (params.q) query.set('q', params.q);
    const suffix = query.toString() ? `?${query}` : '';
    return this.request(`/messages/threads${suffix}`);
  }

  async unreadCount(): Promise<number> {
    const { count } = await this.request<{ count: number }>('/messages/unread-count');
    return count;
  }

  listMessages(threadId: string): Promise<Message[]> {
    return this.request(`/messages/threads/${threadId}/messages`);
  }

  sendMessage(
    threadId: string,
    body: string,
    attachments: OutgoingAttachment[] = []
  ): Promise<Message & { filings: Filing[]; held?: ScanNotice[]; refused?: ScanNotice[] }> {
    return this.request(`/messages/threads/${threadId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body, attachments }),
    });
  }

  markThreadRead(threadId: string): Promise<{ success: boolean }> {
    return this.request(`/messages/threads/${threadId}/read`, { method: 'POST' });
  }

  createThread(input: {
    subject: string;
    body: string;
    participants: { kind: 'user' | 'patient'; id: string }[];
    patientId?: string;
    priority?: string;
  }): Promise<Thread> {
    return this.request('/messages/threads', { method: 'POST', body: JSON.stringify(input) });
  }

  /** Staff directory. Refused for patient actors by design — see the route. */
  listRecipients(q = ''): Promise<{ staff: Recipient[]; patients: Recipient[] }> {
    return this.request(`/messages/recipients?q=${encodeURIComponent(q)}`);
  }

  /** The patient-safe alternative: only this patient's own care team. */
  listCareTeam(patientId?: string): Promise<Recipient[]> {
    const suffix = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    return this.request(`/messages/care-team${suffix}`);
  }

  downloadMessageAttachment(attachmentId: string): Promise<Blob> {
    return this.requestBlob(`/messages/attachments/${attachmentId}`);
  }

  // ── Records ───────────────────────────────────────────────────────────────

  /**
   * Portal sessions cannot reach /medical-records (staff JWT only), so this
   * picks the mirrored portal route when that is the credential in hand.
   */
  listRecords(patientId: string): Promise<unknown[]> {
    return this.credential?.kind === 'portal'
      ? this.request(`/patient-portal/${patientId}/medical-records`)
      : this.request(`/medical-records?patientId=${encodeURIComponent(patientId)}`);
  }

  /** Staff: a quick clinical note on the patient's record (lib/quickNote.ts). */
  // ── Visit recording and the AI scribe ────────────────────────────────────

  /** Whether the practice has speech-to-text set up (Settings → Speech-to-text on the web). */
  scribeStatus(): Promise<{ configured: boolean; provider?: string; diarization?: boolean }> {
    return this.request('/scribe/status');
  }

  /** Record the patient's agreement before anything is recorded; the id goes with each upload. */
  recordVisitConsent(body: { patientId: string; appointmentId?: string | null; method: string; givenBy: string }): Promise<{ id: string }> {
    return this.request('/scribe/consents', { method: 'POST', body: JSON.stringify(body) });
  }

  withdrawVisitConsent(consentId: string): Promise<unknown> {
    return this.request(`/scribe/consents/${encodeURIComponent(consentId)}/withdraw`, { method: 'POST', body: '{}' });
  }

  /** Upload one recorded part (a local file) for transcription. The server keeps no audio. */
  async transcribeVisitPart(
    p: { patientId: string; consentId: string; segment: number; language: string; contentType: string },
    fileUri: string
  ): Promise<{ text?: string; utterances?: { speaker: number | null; text: string }[] }> {
    const audio = await (await fetch(fileUri)).blob();
    const q = new URLSearchParams({ patientId: p.patientId, consentId: p.consentId, segment: String(p.segment), language: p.language });
    return this.request(`/scribe/transcribe?${q.toString()}`, {
      method: 'POST', body: audio as unknown as BodyInit, headers: { 'Content-Type': p.contentType },
    });
  }

  /** Run an AI feature (here the scribe); the draft is a suggestion until reviewed. */
  runAiFeature(key: string, body: { input: string; patientId?: string; entityType?: string }): Promise<{ id: string; draft: string }> {
    return this.request(`/ai/features/${encodeURIComponent(key)}/run`, { method: 'POST', body: JSON.stringify(body) });
  }

  /** Record that the clinician reviewed the AI draft (accepted as is, or edited). */
  reviewAiSuggestion(id: string, body: { action: 'accept' | 'edit' | 'reject'; finalText?: string; attested?: boolean; reason?: string }): Promise<unknown> {
    return this.request(`/ai/suggestions/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify(body) });
  }

  createClinicalNote(patientId: string, note: { title: string; description: string; appointmentId?: string | null }): Promise<MedicalRecord> {
    return this.request('/medical-records', {
      method: 'POST',
      body: JSON.stringify({
        patientId, recordType: 'clinical_note', title: note.title, description: note.description,
        recordDate: new Date().toISOString(), appointmentId: note.appointmentId ?? undefined,
      }),
    });
  }

  /** Staff-only: patient uploads nobody has verified yet, oldest first. */
  listPendingReviews(limit = 25): Promise<PendingReview[]> {
    return this.request(`/medical-records/pending-review?limit=${limit}`);
  }

  reviewDocument(
    recordId: string,
    decision: 'accepted' | 'rejected',
    notes?: string
  ): Promise<{ success: boolean }> {
    return this.request(`/medical-records/${recordId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, notes }),
    });
  }

  downloadRecordAttachment(
    recordId: string,
    attachmentId: string,
    patientId: string
  ): Promise<Blob> {
    return this.credential?.kind === 'portal'
      ? this.requestBlob(`/patient-portal/${patientId}/medical-records/${recordId}/attachments/${attachmentId}`)
      : this.requestBlob(`/medical-records/${recordId}/attachments/${attachmentId}`);
  }

  // ── Appointments ──────────────────────────────────────────────────────────

  listPatientAppointments(patientId: string): Promise<Appointment[]> {
    return this.credential?.kind === 'portal'
      ? this.request(`/patient-portal/${patientId}/appointments`)
      : this.request(`/appointments?patientId=${encodeURIComponent(patientId)}`);
  }

  listAppointments(): Promise<Appointment[]> {
    return this.request('/appointments');
  }

  /**
   * Move a visit along (`PATCH /appointments/:id/status`). The app only sends
   * the forward steps, in_progress and completed; see `nextStatusStep`.
   */
  setAppointmentStatus(id: string, status: 'in_progress' | 'completed'): Promise<Appointment> {
    return this.request(`/appointments/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  // ── Clinical ──────────────────────────────────────────────────────────────

  listPatients(): Promise<PatientRow[]> {
    return this.request('/patients');
  }

  getPatient(id: string): Promise<PatientRow> {
    return this.request(`/patients/${id}`);
  }

  listPrescriptions(patientId?: string): Promise<Prescription[]> {
    const suffix = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    return this.request(`/prescriptions${suffix}`);
  }

  listDiagnoses(patientId?: string): Promise<Diagnosis[]> {
    const suffix = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    return this.request(`/diagnosis${suffix}`);
  }

  listLabOrders(patientId?: string): Promise<LabOrder[]> {
    const suffix = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    return this.request(`/lab-orders${suffix}`);
  }

  // ── Revenue cycle ─────────────────────────────────────────────────────────

  listClaims(): Promise<Claim[]> {
    return this.request('/claims');
  }

  // ── Invoices and payments taken at the desk (Accounts → Payments) ─────────

  listStaffInvoices(status?: string): Promise<StaffInvoice[]> {
    return this.request(`/billing/invoices${status ? `?status=${encodeURIComponent(status)}` : ''}`);
  }

  getInvoicePayments(invoiceId: string): Promise<InvoicePayments> {
    return this.request(`/billing/invoices/${encodeURIComponent(invoiceId)}/payments`);
  }

  /** 201 { payment, invoice }. Errors carry `field` (and `code: 'overpayment'` with `balanceDue`). */
  recordInvoicePayment(
    invoiceId: string,
    input: ManualPaymentInput,
  ): Promise<{ payment: PaymentRow; invoice: InvoicePaymentSummary }> {
    return this.request(`/billing/invoices/${encodeURIComponent(invoiceId)}/payments`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** The practice's Stripe Terminal readers; enabled is false until it takes cards. */
  listCardReaders(): Promise<{ enabled: boolean; readers: CardReader[]; reason?: string }> {
    return this.request('/billing/card-readers');
  }

  /** Sends the balance (or `amount`) to a reader; the patient pays on the reader. */
  startReaderPayment(
    invoiceId: string,
    readerId: string,
    amount?: number
  ): Promise<{ intentId: string; readerId: string; amount: number; currency: string; status: ReaderPaymentStatus }> {
    return this.request(`/billing/invoices/${encodeURIComponent(invoiceId)}/card-present`, {
      method: 'POST',
      body: JSON.stringify(amount === undefined ? { readerId } : { readerId, amount }),
    });
  }

  /** Tap to Pay: a Stripe Terminal connection token for the practice's account, and its location. */
  terminalConnectionToken(): Promise<{ secret: string; locationId: string; merchantDisplayName?: string }> {
    return this.request('/billing/terminal/connection-token', { method: 'POST', body: '{}' });
  }

  /** Tap to Pay: a card-present PaymentIntent for the balance (or `amount`) that the phone collects against. */
  startTapToPay(
    invoiceId: string,
    amount?: number
  ): Promise<{ intentId: string; clientSecret: string; amount: number; currency: string; status: ReaderPaymentStatus }> {
    return this.request(`/billing/invoices/${encodeURIComponent(invoiceId)}/tap-to-pay`, {
      method: 'POST',
      body: JSON.stringify(amount === undefined ? {} : { amount }),
    });
  }

  readerPaymentStatus(
    invoiceId: string,
    intentId: string,
    readerId: string
  ): Promise<{ status: ReaderPaymentStatus; message?: string; amount?: number }> {
    return this.request(
      `/billing/invoices/${encodeURIComponent(invoiceId)}/card-present/${encodeURIComponent(intentId)}?readerId=${encodeURIComponent(readerId)}`
    );
  }

  cancelReaderPayment(invoiceId: string, intentId: string, readerId: string): Promise<{ status: ReaderPaymentStatus }> {
    return this.request(`/billing/invoices/${encodeURIComponent(invoiceId)}/card-present/${encodeURIComponent(intentId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ readerId }),
    });
  }

  /** Manual payments only; needs the void (delete) grant, an admin by default. */
  voidInvoicePayment(
    invoiceId: string,
    paymentId: string,
    reason: string,
  ): Promise<{ payment: PaymentRow; invoice: InvoicePaymentSummary }> {
    return this.request(
      `/billing/invoices/${encodeURIComponent(invoiceId)}/payments/${encodeURIComponent(paymentId)}/void`,
      { method: 'POST', body: JSON.stringify({ reason }) },
    );
  }

  // ── Account ───────────────────────────────────────────────────────────────

  /** The live account. Roles change while someone is signed in; this is how we notice. */
  me(): Promise<Account> {
    return this.request('/auth/me');
  }

  tenantStatus(): Promise<TenantStatus> {
    return this.request('/auth/tenant-status');
  }

  /** Every practice this account works at, and which one this session is in. */
  listMemberships(): Promise<{ active: string | null; practices: Membership[] }> {
    return this.request('/auth/memberships');
  }

  /**
   * Continue in another practice.
   *
   * Returns a fresh token and the account as it stands *there* — including a
   * role that may differ from the one held a moment ago. The caller has to
   * adopt both, which is why this returns them rather than mutating in place.
   */
  switchPractice(practiceId: string): Promise<{ token: string; user: Account }> {
    return this.request('/auth/switch-practice', {
      method: 'POST',
      body: JSON.stringify({ practiceId }),
    });
  }

  /**
   * End the session at the server, not just on the device.
   *
   * Staff sign-out bumps `token_version`, which revokes the JWT everywhere —
   * dropping it locally left a working token on a lost phone. The portal route
   * deletes the session row. Neither is allowed to block signing out: a
   * network failure must still get the person off this device.
   */
  async signOut(): Promise<void> {
    if (this.credential?.kind === 'portal') {
      // The portal deletes the session named in the body (or the cookie, for a browser).
      // Without the token in the body the session row outlived sign-out.
      await this.request('/patient-portal/logout', {
        method: 'POST',
        body: JSON.stringify({ sessionToken: this.credential.token }),
      }).catch(() => undefined);
    } else {
      await this.request('/auth/logout', { method: 'POST' }).catch(() => undefined);
    }
    await this.clearServerCookies();
  }

  /**
   * Remove any session cookies older builds let the phone keep (POST /auth/session/end
   * only clears the caller's own cookies). Sent with cookies on purpose, so the server can
   * expire them; never blocks sign-out.
   */
  async clearServerCookies(): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/api/auth/session/end`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-AureonCare-Client': 'mobile' },
        body: '{}',
      });
    } catch {
      /* offline: nothing to clear that matters */
    }
  }

  /**
   * Is this session still accepted? Asked before signing someone out on a 401, because a
   * 401 can also mean "this route is not for your kind of account" (a patient session on a
   * staff route), and that used to sign people out mid-task. Offline counts as alive.
   */
  async sessionAlive(): Promise<boolean> {
    if (!this.credential) return false;
    const path = this.credential.kind === 'portal'
      ? `/patient-portal/${encodeURIComponent(this.credential.patientId)}/features`
      : '/auth/me';
    try {
      const r = await this.send(path, { headers: this.headers() });
      return r.status !== 401;
    } catch {
      return true;
    }
  }

  /** Push notifications: this phone's Expo token for the signed-in account (staff or patient). */
  registerPushDevice(body: { token: string; platform: string; appVersion?: string | null }): Promise<{ id: string }> {
    return this.request('/push/devices', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Stop pushing to this phone. Never blocks sign-out. */
  async unregisterPushDevice(token: string): Promise<void> {
    await this.request('/push/devices', { method: 'DELETE', body: JSON.stringify({ token }) }).catch(() => undefined);
  }

  mfaStatus(): Promise<MfaStatus> {
    return this.request('/auth/mfa/status');
  }

  beginMfaEnrolment(): Promise<MfaEnrolment> {
    return this.request('/auth/mfa/enroll', { method: 'POST' });
  }

  /** Proves the authenticator works and switches the factor on. Returns recovery codes. */
  confirmMfaEnrolment(code: string): Promise<{ backupCodes?: string[] }> {
    return this.request('/auth/mfa/verify', { method: 'POST', body: JSON.stringify({ code }) });
  }

  disableMfa(password: string): Promise<{ success?: boolean }> {
    return this.request('/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  }

  // ── Sites ─────────────────────────────────────────────────────────────────

  listLocations(): Promise<Location[]> {
    return this.request('/locations');
  }

  // ── Medical camps ─────────────────────────────────────────────────────────

  listCamps(params: { status?: string; locationId?: string } = {}): Promise<Camp[]> {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.locationId) query.set('locationId', params.locationId);
    const suffix = query.toString() ? `?${query}` : '';
    return this.request(`/camps${suffix}`);
  }

  getCamp(id: string): Promise<Camp> {
    return this.request(`/camps/${id}`);
  }

  /** Every station with its live queue depth and longest wait. */
  campBoard(campId: string): Promise<CampStation[]> {
    return this.request(`/camps/${campId}/board`);
  }

  stationQueue(stationId: string): Promise<StationVisit[]> {
    return this.request(`/camps/stations/${stationId}/queue`);
  }

  startVisit(visitId: string): Promise<StationVisit> {
    return this.request(`/camps/visits/${visitId}/start`, { method: 'POST' });
  }

  completeVisit(
    visitId: string,
    input: { outcome?: string; notes?: string } = {}
  ): Promise<StationVisit> {
    return this.request(`/camps/visits/${visitId}/complete`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  listCampRegistrations(params: {
    campId: string;
    status?: string;
    q?: string;
  }): Promise<CampRegistration[]> {
    const query = new URLSearchParams({ campId: params.campId });
    if (params.status) query.set('status', params.status);
    if (params.q) query.set('q', params.q);
    return this.request(`/camp-registrations?${query}`);
  }

  /**
   * Register an attendee. The backend allocates the token number and, if the
   * camp is already running, queues them at the first station — so the reply
   * carries both and the desk does not have to make a second call.
   */
  registerAttendee(input: {
    campId: string;
    fullName: string;
    phone?: string;
    ageYears?: number;
    dateOfBirth?: string;
    gender?: string;
    city?: string;
    consentGiven?: boolean;
    notes?: string;
  }): Promise<{ registration: CampRegistration; firstVisit: StationVisit | null }> {
    return this.request('/camp-registrations', { method: 'POST', body: JSON.stringify(input) });
  }

  recordConsent(registrationId: string): Promise<CampRegistration> {
    return this.request(`/camp-registrations/${registrationId}/consent`, { method: 'POST' });
  }

  queueAtStation(registrationId: string, stationId: string): Promise<StationVisit> {
    return this.request(`/camp-registrations/${registrationId}/queue`, {
      method: 'POST',
      body: JSON.stringify({ stationId }),
    });
  }

  // ── Forms ─────────────────────────────────────────────────────────────────

  /**
   * Forms waiting on a patient. Portal sessions read their own through
   * /patient-portal; staff read any patient's through /form-management.
   */
  listFormSubmissions(patientId?: string): Promise<FormSubmission[]> {
    if (this.credential?.kind === 'portal') {
      if (!patientId) throw new ApiError(400, 'A patient is required to list form requests.');
      return this.request(`/patient-portal/${patientId}/form-requests`);
    }
    const suffix = patientId ? `?patient_id=${encodeURIComponent(patientId)}` : '';
    return this.request(`/form-management/submissions${suffix}`);
  }

  // ── Filling in forms ─────────────────────────────────────────────────────
  // Patients: their requested form with the practice's questions (portal). Staff: a
  // submission (with template_fields), the template list, create and complete.

  getPortalFormRequest(patientId: string, submissionId: string): Promise<{ submission: FormSubmission & { form_data?: Record<string, unknown> }; fields: FormField[]; templateName: string; editable: boolean }> {
    return this.request(`/patient-portal/${patientId}/form-requests/${encodeURIComponent(submissionId)}`);
  }

  submitPortalForm(patientId: string, submissionId: string, formData: Record<string, unknown>): Promise<{ id: string; status: string }> {
    return this.request(`/patient-portal/${patientId}/form-requests/${encodeURIComponent(submissionId)}`, { method: 'PUT', body: JSON.stringify({ form_data: formData }) });
  }

  /** Medicines from the catalogue for a medication_list question (portal: names and strengths only). */
  searchMedications(query: string, patientId?: string): Promise<{ drugName?: string | null; genericName?: string | null; brandName?: string | null; strength?: string | null; dosageForm?: string | null }[]> {
    const q = encodeURIComponent(query);
    if (this.credential?.kind === 'portal') {
      if (!patientId) return Promise.resolve([]);
      return this.request(`/patient-portal/${patientId}/medications/search?q=${q}`);
    }
    return this.request(`/medications/search?query=${q}&limit=20`);
  }

  /** The practice's insurance payers, for a payer question. */
  listInsurancePayers(patientId?: string): Promise<{ id: string; name: string; payer_id?: string | null }[]> {
    if (this.credential?.kind === 'portal') {
      if (!patientId) return Promise.resolve([]);
      return this.request(`/patient-portal/${patientId}/insurance-payers`);
    }
    return this.request('/insurance-payers?active_only=true');
  }

  getFormSubmission(id: string): Promise<FormSubmission & { form_data?: Record<string, unknown>; template_fields?: FormField[]; template_name_ref?: string }> {
    return this.request(`/form-management/submissions/${encodeURIComponent(id)}`);
  }

  listFormTemplates(): Promise<{ id: string; name: string; slug?: string; category_name?: string; fields?: FormField[]; is_active?: boolean }[]> {
    return this.request('/form-management/templates?is_active=true');
  }

  getFormTemplate(id: string): Promise<{ id: string; name: string; fields: FormField[] }> {
    return this.request(`/form-management/templates/${encodeURIComponent(id)}`);
  }

  createFormSubmission(body: Record<string, unknown>): Promise<FormSubmission> {
    return this.request('/form-management/submissions', { method: 'POST', body: JSON.stringify(body) });
  }

  updateFormSubmission(id: string, body: Record<string, unknown>): Promise<FormSubmission> {
    return this.request(`/form-management/submissions/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
  }

  acknowledgeForm(submissionId: string, patientId?: string): Promise<{ success?: boolean }> {
    return this.credential?.kind === 'portal'
      ? this.request(`/patient-portal/${patientId}/form-requests/${submissionId}/acknowledge`, {
          method: 'POST',
        })
      : this.request(`/form-management/submissions/${submissionId}/acknowledge`, {
          method: 'POST',
        });
  }

  downloadFormDocument(submissionId: string, patientId?: string): Promise<Blob> {
    return this.credential?.kind === 'portal'
      ? this.requestBlob(`/patient-portal/${patientId}/form-requests/${submissionId}/document`)
      : this.requestBlob(`/form-management/submissions/${submissionId}/document`);
  }

  // ── Patient self-service ──────────────────────────────────────────────────
  //
  // All portal-only: these endpoints authorise on the portal session's own
  // patient, so there is no staff equivalent to branch to. A patient signed in
  // with a staff-issued JWT (the dual-credential case) cannot reach them, and
  // the screens gate on `actorIsPortal` rather than letting the call 401.

  listBookableProviders(patientId: string): Promise<PortalProvider[]> {
    return this.request(`/patient-portal/${patientId}/providers`);
  }

  listAppointmentTypes(patientId: string): Promise<AppointmentType[]> {
    return this.request(`/patient-portal/${patientId}/appointment-types`);
  }

  /**
   * Book a slot. The server refuses an overlap with the provider's diary or
   * with the patient's own (409), and mints a telehealth link when the type
   * calls for one — so neither is the client's job.
   */
  bookAppointment(
    patientId: string,
    input: {
      provider_id?: string | null;
      start_time: string;
      end_time: string;
      duration_minutes?: number;
      appointment_type?: string;
      reason?: string;
    }
  ): Promise<Appointment> {
    return this.request(`/patient-portal/${patientId}/appointments`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /**
   * Free times on one day for moving `appointmentId` (its own length; it never
   * clashes with itself). Future times only, on the practice's wall clock.
   */
  listRescheduleSlots(
    patientId: string,
    appointmentId: string,
    providerId: string,
    date: string,
  ): Promise<RescheduleSlot[]> {
    const qs = new URLSearchParams({ provider_id: providerId, date, appointment_id: appointmentId });
    return this.request(`/patient-portal/${patientId}/appointment-slots?${qs}`);
  }

  /**
   * Move a visit. `startTime` is "YYYY-MM-DD HH:MM:SS" on the practice clock.
   * Refusals (notice period, clash, not movable) come back as ApiError with
   * the server's own wording, which the screen shows as-is. The answer is the
   * moved row plus `previous_start_time`.
   */
  rescheduleAppointment(
    patientId: string,
    appointmentId: string,
    input: { startTime: string; providerId?: string | null; reason?: string | null },
  ): Promise<Appointment & { previous_start_time?: string | null }> {
    return this.request(`/patient-portal/${patientId}/appointments/${appointmentId}/reschedule`, {
      method: 'POST',
      body: JSON.stringify({
        start_time: input.startTime,
        ...(input.providerId ? { provider_id: input.providerId } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
      }),
    });
  }

  /** The portal twin for a patient session, the staff route otherwise. */
  private deletionBase(): string {
    const c = this.credential;
    return c?.kind === 'portal' ? `/patient-portal/${encodeURIComponent(c.patientId)}/account` : '/account';
  }

  /** What deleting this account removes and keeps, and anything that blocks it. */
  getDeletionSummary(): Promise<Partial<DeletionSummary>> {
    return this.request(`${this.deletionBase()}/deletion`);
  }

  /**
   * Delete the signed-in account. Staff: `DELETE /account`; patient:
   * `POST /patient-portal/:id/account/delete`. Errors (400 field, 401 wrong
   * password, 423 locked, 409 blockers) come back with the server's wording.
   */
  deleteOwnAccount(body: { confirm: string } & ({ password: string } | { mobileCode: string; codeVerifier: string })): Promise<{ deleted?: boolean; message?: string }> {
    const portal = this.credential?.kind === 'portal';
    return this.request(portal ? `${this.deletionBase()}/delete` : '/account', {
      method: portal ? 'POST' : 'DELETE',
      body: JSON.stringify(body),
    });
  }

  /**
   * Cancel a visit (`POST …/appointments/:id/cancel`). The row is kept as
   * cancelled, held to the practice's rules: refusals (`not_allowed`,
   * `notice_period`, `past`, `already_cancelled`) come back as ApiError with
   * the server's wording, and a late cancellation answers with `fee`.
   */
  cancelAppointment(
    patientId: string,
    appointmentId: string,
    reason?: string | null,
  ): Promise<{ appointment: Appointment; fee?: CancellationFee }> {
    return this.request(`/patient-portal/${patientId}/appointments/${appointmentId}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    });
  }

  /**
   * Which specialty-dependent portal features this patient's practice uses
   * (`GET /patient-portal/:id/features`: group classes, meal plans, food
   * diary). The app does not show any of those screens yet; this is the gate
   * any that are added must use. A server without the route (404), or any
   * failure, reads as "none": hiding a feature is the safe mistake.
   */
  async portalFeatures(patientId: string): Promise<PortalFeatures> {
    try {
      const raw = await this.request<Partial<Record<keyof PortalFeatures, unknown>>>(
        `/patient-portal/${patientId}/features`
      );
      return {
        groupClasses: raw?.groupClasses === true,
        mealPlans: raw?.mealPlans === true,
        foodDiary: raw?.foodDiary === true,
        part2: raw?.part2 === true,
      };
    } catch {
      return { ...NO_PORTAL_FEATURES };
    }
  }

  // ── Recalls (staff; the route requires the appointments module) ─────────

  /** Recalls that are due, soonest first. */
  listDueRecalls(): Promise<Recall[]> {
    return this.request('/recalls?status=due&window=all');
  }

  /** Email the patient a reminder now. `sent: false` carries the reason (no email address). */
  remindRecall(id: string): Promise<{ sent: boolean; reason?: string }> {
    return this.request(`/recalls/${encodeURIComponent(id)}/remind`, { method: 'POST', body: '{}' });
  }

  /** Log a phone call about a recall and how it went. */
  logRecallCall(id: string, outcome: RecallCallOutcome): Promise<unknown> {
    return this.request(`/recalls/${encodeURIComponent(id)}/contacts`, {
      method: 'POST',
      body: JSON.stringify({ channel: 'phone', outcome }),
    });
  }

  // ── Classes (group sessions) and meal plans; gate on portalFeatures ───────

  /** Upcoming classes this practice takes online bookings for, with my place in each. */
  listGroupSessions(patientId: string): Promise<GroupSession[]> {
    return this.request(`/patient-portal/${patientId}/group-sessions`);
  }

  /** Book a place, or join the waitlist when the class is full and allows one. */
  joinGroupSession(patientId: string, sessionId: string): Promise<{ status: string; waitlistPosition: number | null }> {
    return this.request(`/patient-portal/${patientId}/group-sessions/${encodeURIComponent(sessionId)}/join`, {
      method: 'POST',
      body: '{}',
    });
  }

  leaveGroupSession(patientId: string, sessionId: string): Promise<{ success: boolean }> {
    return this.request(`/patient-portal/${patientId}/group-sessions/${encodeURIComponent(sessionId)}/leave`, {
      method: 'POST',
      body: '{}',
    });
  }

  /** Active meal plans the practitioner has shared with this patient. */
  listMealPlans(patientId: string): Promise<SharedMealPlan[]> {
    return this.request(`/patient-portal/${patientId}/meal-plans`);
  }

  // ── Food diary (portal; gate on portalFeatures().foodDiary) ──────────────

  /** Entries, the active shared meal plan's targets and shared reviews for a range (at most 3 months). */
  getFoodDiary(patientId: string, from: string, to: string): Promise<DiaryPage> {
    return this.request(`/patient-portal/${patientId}/food-diary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  }

  searchDiaryFoods(patientId: string, q: string): Promise<FoodHit[]> {
    return this.request(`/patient-portal/${patientId}/food-diary/foods?q=${encodeURIComponent(q)}`);
  }

  /** A packaged food from its barcode (GTIN). 404 when the food database doesn't know it. */
  lookupDiaryBarcode(patientId: string, gtin: string): Promise<FoodHit> {
    return this.request(`/patient-portal/${patientId}/food-diary/barcode/${encodeURIComponent(gtin)}`);
  }

  /** Log a line. `photoBase64` is a JPEG already shrunk on the phone; the server re-encodes and encrypts it. */
  addDiaryEntry(patientId: string, body: Record<string, unknown>): Promise<DiaryEntry> {
    return this.request(`/patient-portal/${patientId}/food-diary`, { method: 'POST', body: JSON.stringify(body) });
  }

  deleteDiaryEntry(patientId: string, entryId: string): Promise<{ success: boolean }> {
    return this.request(`/patient-portal/${patientId}/food-diary/${encodeURIComponent(entryId)}`, { method: 'DELETE' });
  }

  /** The entry's photo, as an image source with this session's credential. */
  diaryPhotoSource(patientId: string, entryId: string): { uri: string; headers: Record<string, string> } {
    const { url, headers } = this.fileSource(`/patient-portal/${patientId}/food-diary/${encodeURIComponent(entryId)}/photo`);
    return { uri: url, headers };
  }

  // ── Patient billing ───────────────────────────────────────────────────────

  /**
   * The patient's sent invoices, and whether the practice takes cards
   * (Stripe Connect ready). Drafts and voided invoices never reach the portal.
   */
  listPatientInvoices(patientId: string): Promise<PatientInvoices> {
    return this.request(`/patient-portal/${patientId}/invoices`);
  }

  /**
   * Start paying an invoice. The server creates a hosted Stripe checkout for
   * the balance and answers with its URL; the card is typed on Stripe's page,
   * never into this app, which keeps the app out of card-data scope.
   */
  startInvoicePayment(
    patientId: string,
    invoiceId: string
  ): Promise<{ url: string; amount?: number; currency?: string }> {
    return this.request(`/patient-portal/${patientId}/invoices/${encodeURIComponent(invoiceId)}/pay`, {
      method: 'POST',
      body: '{}',
    });
  }

  /** Cards the patient keeps with the practice (Stripe, on the practice's account). */
  listSavedCards(patientId: string): Promise<{ enabled: boolean; cards: SavedCard[]; autopayCardId?: string | null; practiceName?: string | null }> {
    return this.request(`/patient-portal/${patientId}/cards`);
  }

  /** A Stripe-hosted page where the patient adds a card; the card never touches this app. */
  startCardSetup(patientId: string): Promise<{ url: string }> {
    return this.request(`/patient-portal/${patientId}/cards/setup`, { method: 'POST', body: '{}' });
  }

  /** Autopay: the practice charges this card for new invoices once due. Needs the patient's consent. */
  enableAutopay(patientId: string, cardId: string): Promise<{ enabled: boolean; cardId: string }> {
    return this.request(`/patient-portal/${patientId}/autopay`, {
      method: 'PUT',
      body: JSON.stringify({ paymentMethodId: cardId, consent: true }),
    });
  }

  disableAutopay(patientId: string): Promise<{ enabled: boolean }> {
    return this.request(`/patient-portal/${patientId}/autopay`, { method: 'DELETE' });
  }

  removeSavedCard(patientId: string, cardId: string): Promise<{ removed: boolean }> {
    return this.request(`/patient-portal/${patientId}/cards/${encodeURIComponent(cardId)}`, { method: 'DELETE' });
  }

  /**
   * Pay what is owed with a saved card. 'requires_action' means the bank wants the
   * patient to confirm: nothing was charged, and the hosted pay link should be used.
   */
  payWithSavedCard(
    patientId: string,
    invoiceId: string,
    cardId: string
  ): Promise<{ status: 'paid' | 'requires_action'; amount?: number; currency?: string }> {
    return this.request(`/patient-portal/${patientId}/invoices/${encodeURIComponent(invoiceId)}/pay-saved`, {
      method: 'POST',
      body: JSON.stringify({ paymentMethodId: cardId }),
    });
  }

  listWaitlist(patientId: string): Promise<WaitlistEntry[]> {
    return this.request(`/patient-portal/${patientId}/waitlist`);
  }

  joinWaitlist(
    patientId: string,
    input: { providerId?: string | null; preferredDate: string; appointmentType?: string; reason?: string }
  ): Promise<{ waitlistEntry: WaitlistEntry }> {
    return this.request(`/patient-portal/${patientId}/waitlist`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  leaveWaitlist(patientId: string, entryId: string): Promise<unknown> {
    return this.request(`/patient-portal/${patientId}/waitlist/${entryId}`, { method: 'DELETE' });
  }

  /** What the patient is currently taking, from their own portal session. */
  listActivePrescriptions(patientId: string): Promise<Prescription[]> {
    return this.request(`/patient-portal/${patientId}/prescriptions/active`);
  }

  // ── Waitlist, staff side (admin and receptionist; see lib/waitlist.ts) ────

  listStaffWaitlist(filters: { status?: string; date?: string; providerId?: string } = {}): Promise<StaffWaitlistEntry[]> {
    const q = new URLSearchParams();
    if (filters.status && filters.status !== 'all') q.set('status', filters.status);
    if (filters.date) q.set('date', filters.date);
    if (filters.providerId) q.set('providerId', filters.providerId);
    const suffix = q.toString() ? `?${q}` : '';
    return this.request(`/waitlist/admin/all${suffix}`);
  }

  /**
   * A slot opened: mark the next waiting person for that date (and clinician)
   * as offered, for 24 hours. The server picks who (priority, then longest
   * waiting) and does not contact them; the answer says whom to call.
   */
  offerWaitlistSlot(input: { date: string; providerId?: string | number | null }): Promise<{
    success: boolean;
    message?: string;
    patient: { id: string; name: string; email: string | null; waitlistId: string | number; expiresAt: string };
    waitlistEntry: StaffWaitlistEntry;
  }> {
    return this.request('/waitlist/admin/notify-next', {
      method: 'POST',
      body: JSON.stringify({ date: input.date, providerId: input.providerId ?? undefined }),
    });
  }

  /** The patient has been booked: take them off the active list. */
  markWaitlistBooked(id: string | number): Promise<{ success: boolean; waitlistEntry: StaffWaitlistEntry }> {
    return this.request(`/waitlist/admin/${encodeURIComponent(String(id))}/scheduled`, { method: 'POST', body: '{}' });
  }

  /** Remove an entry (admin only; the route marks it cancelled). */
  removeWaitlistEntry(id: string | number): Promise<{ success: boolean }> {
    return this.request(`/waitlist/${encodeURIComponent(String(id))}`, { method: 'DELETE' });
  }

  // ── Tasks and notifications ───────────────────────────────────────────────

  listTasks(): Promise<Task[]> {
    return this.request('/tasks');
  }

  updateTask(id: string, patch: Partial<Pick<Task, 'status' | 'priority' | 'title'>>): Promise<Task> {
    return this.request(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(patch) });
  }

  /** The signed-in person's notifications: staff through /notifications, patients through the portal. */
  listNotifications(userId?: string): Promise<Notification[]> {
    if (this.credential?.kind === 'portal') {
      return this.request(`/patient-portal/${encodeURIComponent(this.credential.patientId)}/notifications`);
    }
    const suffix = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return this.request(`/notifications${suffix}`);
  }

  markNotificationRead(id: string): Promise<Notification> {
    if (this.credential?.kind === 'portal') {
      return this.request(
        `/patient-portal/${encodeURIComponent(this.credential.patientId)}/notifications/${encodeURIComponent(id)}/read`,
        { method: 'PUT' }
      );
    }
    return this.request(`/notifications/${id}/read`, { method: 'PUT' });
  }

  // ── Find a practice (public directory; works signed out) ──────────────────

  /** The query goes in the body, never the URL (no search logs — see routes/directory.js). */
  searchDirectory(q: string): Promise<DirectoryAnswer> {
    return this.request('/directory/search', { method: 'POST', body: JSON.stringify({ q }) });
  }

  // ── The patient's own profile (portal) ────────────────────────────────────

  getPortalProfile(patientId: string): Promise<PortalProfile> {
    return this.request(`/patient-portal/${patientId}/profile`);
  }

  updatePortalProfile(patientId: string, patch: Record<string, unknown>): Promise<PortalProfile> {
    return this.request(`/patient-portal/${patientId}/profile`, { method: 'PUT', body: JSON.stringify(patch) });
  }

  // ── Sick notes ────────────────────────────────────────────────────────────
  // A patient reads their own through the portal; clinicians use /sick-notes.

  /** 42 CFR Part 2: the patient's consents and every disclosure of their SUD records. */
  getMyPart2(patientId: string): Promise<Part2Overview> {
    return this.request(`/patient-portal/${patientId}/part2`);
  }

  signPart2Consent(patientId: string, body: Part2ConsentDraft & { agree: boolean }): Promise<Part2Consent> {
    return this.request(`/patient-portal/${patientId}/part2/consents`, { method: 'POST', body: JSON.stringify(body) });
  }

  revokePart2Consent(patientId: string, consentId: string): Promise<{ id: string; active: boolean }> {
    return this.request(`/patient-portal/${patientId}/part2/consents/${encodeURIComponent(consentId)}/revoke`, { method: 'POST', body: '{}' });
  }

  /** Staff: every entry that can be marked Part 2 on its own, with its current flag. */
  part2Entries(patientId: string): Promise<Part2EntryRows> {
    return this.request(`/part2/patients/${encodeURIComponent(patientId)}/entries`);
  }

  /** Staff (clinicians and admins): mark or unmark one entry as 42 CFR Part 2. */
  setPart2Entry(table: Part2Table, id: string, on: boolean): Promise<{ id: string; table: Part2Table; protected: boolean }> {
    return this.request(`/part2/entries/${table}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ protected: on }) });
  }

  /** Whether this practice can send prescriptions to a European national service, and which one. */
  euErxStatus(): Promise<EuErxStatus> {
    return this.request('/eu-erx/status');
  }

  sendEuErx(prescriptionId: string, body: EuErxSendBody): Promise<EuErxSent> {
    return this.request(`/eu-erx/prescriptions/${encodeURIComponent(prescriptionId)}/send`, { method: 'POST', body: JSON.stringify(body) });
  }

  euErxPrescription(prescriptionId: string): Promise<{ status: string | null; network: string | null; reference: string | null; sentAt: string | null; error: string | null; simulated: boolean; accessCode?: string; optionCode?: string; patientCode?: string }> {
    return this.request(`/eu-erx/prescriptions/${encodeURIComponent(prescriptionId)}`);
  }

  /** The patient's reminder channels (email, sms, whatsapp), as saved in the portal. */
  getMyNotificationPrefs(patientId: string): Promise<{ channel_type: string; is_enabled: boolean; contact_info: string | null }[]> {
    return this.request(`/patient-portal/${patientId}/notification-preferences`);
  }

  setMyNotificationPref(patientId: string, body: { channel_type: 'email' | 'sms' | 'whatsapp'; is_enabled: boolean; contact_info?: string | null }): Promise<{ channel_type: string; is_enabled: boolean; contact_info: string | null }> {
    return this.request(`/patient-portal/${patientId}/notification-preferences`, { method: 'PUT', body: JSON.stringify(body) });
  }

  listMySickNotes(patientId: string): Promise<SickNote[]> {
    return this.request(`/patient-portal/${patientId}/sick-notes`);
  }

  getMySickNoteDocument(patientId: string, noteId: string): Promise<{ html: string; reference: string }> {
    return this.request(`/patient-portal/${patientId}/sick-notes/${encodeURIComponent(noteId)}/document`);
  }

  listMySickNoteRequests(patientId: string): Promise<SickNoteRequest[]> {
    return this.request(`/patient-portal/${patientId}/sick-note-requests`);
  }

  requestSickNote(patientId: string, body: Record<string, unknown>): Promise<SickNoteRequest> {
    return this.request(`/patient-portal/${patientId}/sick-note-requests`, { method: 'POST', body: JSON.stringify(body) });
  }

  cancelSickNoteRequest(patientId: string, requestId: string): Promise<SickNoteRequest> {
    return this.request(`/patient-portal/${patientId}/sick-note-requests/${encodeURIComponent(requestId)}/cancel`, { method: 'POST', body: '{}' });
  }

  declineSickNoteRequest(requestId: string, reason: string): Promise<{ request: SickNoteRequest }> {
    return this.request(`/sick-notes/requests/${encodeURIComponent(requestId)}/decline`, { method: 'POST', body: JSON.stringify({ reason }) });
  }

  listSickNotes(patientId: string): Promise<{ notes: SickNote[]; requests?: SickNoteRequest[]; canIssue: boolean; adjustments: Record<string, string>; maxDays: number }> {
    return this.request(`/sick-notes?patientId=${encodeURIComponent(patientId)}`);
  }

  issueSickNote(body: Record<string, unknown>): Promise<{ note: SickNote }> {
    return this.request('/sick-notes', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Where to download a sick note's locked PDF, with this session's credential. */
  sickNotePdfSource(noteId: string, patientId?: string): { url: string; headers: Record<string, string> } {
    return this.documentSource({ kind: 'sickNote', noteId }, patientId);
  }

  getSickNoteDocument(noteId: string): Promise<{ html: string; reference: string }> {
    return this.request(`/sick-notes/${encodeURIComponent(noteId)}/document`);
  }

  emailSickNote(noteId: string): Promise<{ emailed: boolean; to: string }> {
    return this.request(`/sick-notes/${encodeURIComponent(noteId)}/email`, { method: 'POST', body: '{}' });
  }

  voidSickNote(noteId: string, reason: string): Promise<{ note: SickNote }> {
    return this.request(`/sick-notes/${encodeURIComponent(noteId)}/void`, { method: 'POST', body: JSON.stringify({ reason }) });
  }
}

/** Rebuilt whenever the server or the credential changes. */
export const makeClient = async (baseUrl: string): Promise<ApiClient> => {
  const staff = await credentials.getStaffToken();
  const portal = await credentials.getPortalToken();
  if (staff) return new ApiClient(baseUrl, { kind: 'staff', token: staff });
  if (portal) return new ApiClient(baseUrl, { kind: 'portal', token: portal, patientId: '' });
  return new ApiClient(baseUrl, null);
};
