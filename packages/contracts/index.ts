export type Mood = 'low' | 'uneasy' | 'neutral' | 'good' | 'great';
export type Energy = 'low' | 'medium' | 'high';
export type ActionStatus = 'pending' | 'done' | 'skipped';
export interface Goal { id: string; title: string; active: boolean; createdAt: string; }
export interface Checkin { id: string; day: string; mood: Mood | null; energy: Energy | null; note: string | null; createdAt: string; }
export interface CheckinInput { day: string; mood?: Mood | null; energy?: Energy | null; note?: string | null; }
export type QuickCheckin = { day:string; mood:Mood; quick:true };
export interface ActionSuggestion { goalId: string | null; text: string; minutes: number; }
export interface Action extends ActionSuggestion { id: string; day: string; status: ActionStatus; reminderAt?: number; createdAt: string; }
export interface DaySummary { day: string; mood: Mood | null; energy: Energy | null; checkinCount: number; doneCount: number; skippedCount: number; pendingCount: number; }
export interface Today { day: string; goals: Goal[]; checkin: Checkin | null; suggestion: ActionSuggestion; customOnly?:true; actions: Action[]; }
export interface AuraApi {
 today(day?: string): Promise<Today>;
 week(day?: string): Promise<DaySummary[]>;
 addGoal(title: string, key: string): Promise<Goal>;
 archiveGoal(id: string, key: string): Promise<Goal>;
 checkin(input: CheckinInput | QuickCheckin, key: string): Promise<Checkin>;
 confirmAction(input: ActionSuggestion & { day: string; custom?: true }, key: string): Promise<Action>;
 setActionStatus(id: string, status: 'done'|'skipped', key: string): Promise<Action>;
 setReminder(id: string, enabled: boolean, key: string): Promise<{id:string;enabled:boolean;dueAt:number|null}>;
 deletionPreview(): Promise<{confirmation:string|null}>;
 erase(confirmation: string): Promise<{erased:boolean}>;
}
