export type Modality = string;
export type ModalityGroup = string;
export type BillingScope = string;
export type PaymentGatewayProvider = 'asaas' | 'pagbank';
export type CalendarEventType =
  | 'particular'
  | 'reposicao'
  | 'reuniao'
  | 'atendimento'
  | 'extra'
  | 'block';
export type ReceiverType = 'hp' | 'teacher';
export type ClassFormat = 'presencial' | 'online' | 'hibrido';
export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'random';
export type RentPaymentStatus = 'not_applicable' | 'pending' | 'paid' | 'overdue' | 'waived';
export type InstallmentStatus =
  | 'not_applicable'
  | 'pending'
  | 'paid'
  | 'overdue'
  | 'waived'
  | 'cancelled';
export type EvaluationCode = 'AV1' | 'AV2' | 'AV3';

export interface ProgramCourse {
  code: string;
  name: string;
  short_name: string;
  billing_group: string;
  receiver_type: ReceiverType;
  consolidate_billing: boolean;
  has_combo_rules: boolean;
  color: string;
  position: number;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ChurnReason {
  id: string;
  name: string;
  position: number;
  active: boolean;
  created_at?: string;
}

export interface ChurnEvent {
  id: string;
  student_id: string;
  enrollment_id: string | null;
  event_type: 'cancelled' | 'paused' | 'reactivated';
  reason_id: string | null;
  reason_notes: string | null;
  effective_date: string;
  recorded_by: string | null;
  created_at: string;
}

export interface ClassCancellation {
  id: string;
  class_id: string | null;
  calendar_event_id: string | null;
  cancelled_date: string;
  start_time: string | null;
  end_time: string | null;
  teacher_id: string | null;
  reason: string;
  notified_students_count: number;
  replacement_event_id: string | null;
  recorded_by: string | null;
  created_at: string;
}

export interface PrivateLessonCharge {
  id: string;
  student_id: string;
  teacher_id: string | null;
  calendar_event_id: string | null;
  package_group_id: string | null;
  lesson_index: number;
  lesson_total: number;
  lesson_date: string;
  amount: number;
  status: 'pending' | 'paid' | 'waived' | 'cancelled';
  paid_at: string | null;
  paid_amount: number | null;
  payment_method: 'pix' | 'boleto' | 'cash' | 'card' | 'transfer' | null;
  receipt_url: string | null;
  paid_by_user_id: string | null;
  notes: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface UserProfile {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  avatar_url: string | null;
  role: string;
  created_at: string;
}

export interface School {
  id: string;
  name: string;
  created_at: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  color: string;
  position: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Teacher {
  id: string;
  full_name: string;
  whatsapp: string | null;
  email: string | null;
  cpf: string | null;
  bank_name: string | null;
  bank_agency: string | null;
  bank_account: string | null;
  pix_key: string | null;
  pix_key_type: PixKeyType | null;
  pix_receiver_name: string | null;
  pix_city: string | null;
  is_partner_owner: boolean;
  monthly_rent: number;
  rent_due_day: number;
  ssa_payout_per_student: number;
  contract_path: string | null;
  contract_name: string | null;
  contract_template?: string;
  active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeacherRentPayment {
  id: string;
  teacher_id: string;
  academic_year: number;
  reference_month: number; // 1..12
  expected_amount: number;
  status: RentPaymentStatus;
  paid_at: string | null;
  paid_amount: number | null;
  receipt_url: string | null;
  paid_by_user_id: string | null;
  notes: string | null;
}

export interface Course {
  id: string;
  subject_id: string;
  modality: Modality;
  enrollment_fee: number;
  monthly_fee: number;
  max_discount_pct: number;
  receiver_type: ReceiverType;
  payout_recipient_teacher_id: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CourseTeacher {
  course_id: string;
  teacher_id: string;
}

export interface ClassItem {
  id: string;
  course_id: string;
  code: string;
  name: string;
  teacher_id: string | null;
  format: ClassFormat;
  max_students: number | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClassSchedule {
  id: string;
  class_id: string;
  day_of_week: number; // 0=Dom .. 6=Sab
  start_time: string;
  end_time: string;
  room: string | null;
}

export interface ComboRule {
  id: string;
  modality_group: ModalityGroup;
  subject_id: string;
  min_subjects: 2 | 3 | 4;
  unit_monthly_price: number;
  updated_at: string;
}

export interface Student {
  id: string;
  registration_number: string;
  lead_id: string | null;
  full_name: string;
  whatsapp: string | null;
  birth_date: string | null;
  school_id: string | null;
  guardian_name: string | null;
  guardian_whatsapp: string | null;
  guardian_cpf: string | null;
  guardian_email: string | null;
  format: ClassFormat;
  due_day: number;
  late_fee_amount?: number;
  enrolled_at: string;
  notes: string | null;
  avatar_url: string | null;
  received_handout: boolean;
  pedagogical_level: number | null;
  asaas_customer_id: string | null;
  active: boolean;
  deactivated_at?: string | null;
  last_churn_reason_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Enrollment {
  id: string;
  student_id: string;
  academic_year: number;
  course_id: string;
  class_id: string | null;
  teacher_id: string | null;
  modality: Modality;
  base_monthly_fee: number;
  combo_monthly_fee: number;
  discount_pct: number;
  discount_amount: number;
  net_monthly_fee: number;
  enrollment_fee: number;
  enrolled_at: string;
  ended_at: string | null;
  status: 'active' | 'paused' | 'cancelled';
  created_at: string;
  updated_at: string;
}

export interface PedagogicalEvaluation {
  id: string;
  student_id: string;
  academic_year: number;
  code: EvaluationCode;
  completed: boolean;
  completed_at: string | null;
  score: number | null;
  notes: string | null;
}

export interface Installment {
  id: string;
  student_id: string;
  academic_year: number;
  billing_scope: BillingScope;
  enrollment_id: string | null;
  teacher_id: string | null;
  kind: 'enrollment_fee' | 'tuition';
  reference_month: number; // 0 = MAT, 1..12 = JAN..DEZ
  due_date: string | null;
  gross_amount: number;
  discount_amount: number;
  net_amount: number;
  status: InstallmentStatus;
  paid_at: string | null;
  paid_amount: number | null;
  payment_method: 'pix' | 'boleto' | 'cash' | 'card' | 'transfer' | null;
  receipt_url: string | null;
  asaas_payment_id: string | null;
  asaas_invoice_url: string | null;
  asaas_pix_payload: string | null;
  gateway_provider?: PaymentGatewayProvider | null;
  gateway_payment_id?: string | null;
  gateway_invoice_url?: string | null;
  paid_by_user_id: string | null;
  paid_via: 'manual' | 'ai_assisted' | 'asaas_webhook' | 'pagbank_webhook' | null;
  notes: string | null;
}

export interface CrmPendingLead {
  id: string;
  name: string;
  phone: string;
  avatar_url: string | null;
  source: string;
  enrollment_status: 'pendente' | 'matriculado';
  created_at: string;
}

export interface ReservationCourseSelection {
  course_id: string;
  class_id: string | null;
  modality: Modality;
  label: string;
}

export interface Reservation {
  id: string;
  token: string;
  source: 'crm_link' | 'link_publico';
  lead_id: string | null;
  academic_year: number;
  status: 'link_gerado' | 'reserva_pendente' | 'convertida' | 'cancelada';
  prefill_name: string | null;
  prefill_phone: string | null;
  student_name: string | null;
  student_whatsapp: string | null;
  birth_date: string | null;
  guardian_name: string | null;
  guardian_whatsapp: string | null;
  guardian_cpf: string | null;
  guardian_email: string | null;
  due_day: number | null;
  notes: string | null;
  selected_courses: ReservationCourseSelection[];
  converted_student_id: string | null;
  submitted_at: string | null;
  converted_at: string | null;
  created_at: string;
}

export interface AdmSettings {
  id: boolean;
  whatsapp_client_mode: 'crm_shared' | 'custom';
  whatsapp_client_instance: string;
  whatsapp_team_instance: string;
  whatsapp_team_phone: string;
  whatsapp_team_status: 'connected' | 'disconnected' | 'connecting';
  openrouter_model: string;
  agent_rules: string;
  ssa_contract_path: string | null;
  ssa_contract_name: string | null;
  ssa_contract_template?: string;
  smtp_provider?: string;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
  smtp_user?: string;
  smtp_from_name?: string;
  asaas_environment: 'sandbox' | 'production';
  payment_gateway_default?: PaymentGatewayProvider;
  pagbank_environment?: 'sandbox' | 'production';
  default_private_lesson_price?: number;
  default_late_fee?: number;
  default_academic_year?: number;
  feedback_whatsapp: string;
  pix_charge_template: string;
  updated_at: string;
}

export interface CrmWhatsAppSettings {
  instance_name: string;
  phone: string;
  status: 'connected' | 'disconnected' | 'connecting';
}

export interface StudentContract {
  id: string;
  token: string;
  envelope_token?: string | null;
  student_id: string;
  academic_year: number;
  scope: string;
  teacher_id: string | null;
  title: string;
  rendered_body: string;
  document_hash: string;
  status: 'pending' | 'viewed' | 'signed' | 'cancelled';
  sent_channels: { email?: boolean; whatsapp?: boolean };
  recipient_name: string | null;
  recipient_email: string | null;
  recipient_phone: string | null;
  recipient_cpf: string | null;
  sent_at: string;
  viewed_at: string | null;
  signed_at: string | null;
  signer_name: string | null;
  signer_cpf: string | null;
  signer_ip: string | null;
  signer_user_agent: string | null;
  created_at: string;
}

export interface MiniDashStats {
  totalStudents: number;
  enemStudents: number;
  ssaStudents: number;
  totalEnrollments: number;
  bySubject: Array<{ code: string; count: number }>;
}

export interface SchedulingPeriod {
  start: string; // "09:00"
  end: string; // "11:00"
}

export interface SchedulingDayRule {
  enabled: boolean;
  start?: string; // retrocompatibilidade
  end?: string; // retrocompatibilidade
  periods?: SchedulingPeriod[];
}

export interface SchedulingSettings {
  id: boolean;
  active: boolean;
  teacher_id: string | null;
  duration_minutes: number;
  buffer_minutes: number;
  min_notice_hours: number;
  max_days_ahead: number;
  block_during_classes: boolean;
  notify_whatsapp: string;
  location_address: string;
  maps_url: string;
  weekly_schedule: Record<string, SchedulingDayRule>;
  updated_at?: string;
}

export interface SchedulingBlock {
  id: string;
  block_date: string; // YYYY-MM-DD
  all_day: boolean;
  start_time: string | null;
  end_time: string | null;
  reason: string | null;
  created_at?: string;
}
