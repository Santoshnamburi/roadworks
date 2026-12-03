export interface Grievance {
  id: number;
  reference: string;
  companyId: number;
  packageId: number;
  category: string;
  subject: string;
  description: string;
  amount: number | null;
  referenceNo: string | null;
  status: string;
  level: number;
  officerId: number | null;
  officerName: string | null;
  officerLevel1Name: string | null;
  officerLevel2Name: string | null;
  officerLevel3Name: string | null;
  slaStage: string;
  slaDeadlineAt: string;
  slaDeadlineOriginalAt: string;
  pauseStartedAt: string | null;
  pausedWorkingDays: number;
  resolvedAt: string | null;
  closedAt: string | null;
  breachedAt: string | null;
  reopenCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: number;
  author_id: number;
  author_role: string;
  body: string;
  created_at: string;
}

export interface Note {
  id: number;
  author_id: number;
  body: string;
  created_at: string;
}

export interface Attachment {
  id: number;
  filename: string;
  mime_type: string;
  size_bytes: number;
  visibility: 'public' | 'internal';
  created_at: string;
}

export interface GrievanceDetailData {
  grievance: Grievance;
  messages: Message[];
  notes: Note[];
  attachments: Attachment[];
}
