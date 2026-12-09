/** Shared EQUA Personal OS contracts. */
export type UserRole = 'USER' | 'ADMIN';
export type GoalStatus = 'ACTIVE' | 'COMPLETED' | 'PAUSED';
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'COMPLETED' | 'ON_HOLD';
export type HabitCadence = 'DAILY' | 'WEEKLY' | 'CUSTOM';
export type HabitStatus = 'ACTIVE' | 'ARCHIVED';
export interface PersonalRecord { id: string; userId: string; createdAt: string; updatedAt: string }
export interface Goal extends PersonalRecord { title: string; description: string | null; status: GoalStatus; targetDate: string | null; progress: number }
export interface Task extends PersonalRecord { title: string; description: string | null; status: TaskStatus; priority: TaskPriority; dueDate: string | null; completedAt: string | null; goalId: string | null; projectId: string | null }
export interface Project extends PersonalRecord { name: string; description: string | null; status: ProjectStatus }
export interface Habit extends PersonalRecord { title: string; cadence: HabitCadence; status: HabitStatus }
export interface HabitCheckIn { id: string; habitId: string; date: string; createdAt: string }
export interface Idea extends PersonalRecord { title: string; content: string }
export interface Note extends PersonalRecord { title: string; content: string }
export interface CalendarEvent extends PersonalRecord { title: string; description: string | null; startsAt: string; endsAt: string }
export interface TimeEntry extends PersonalRecord { title: string; startedAt: string; endedAt: string | null; durationSec: number; category: 'WORK' | 'LIFE' }
