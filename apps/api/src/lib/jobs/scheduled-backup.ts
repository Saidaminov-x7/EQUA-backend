// apps/api/src/lib/jobs/scheduled-backup.ts
import { PrismaClient } from '@prisma/client';
import { FastifyBaseLogger } from 'fastify';

/**
 * Ежедневная фоновая задача создания записи снапшота целостности базы данных
 */
export async function runScheduledBackup(prisma: PrismaClient, logger?: FastifyBaseLogger) {
  try {
    const [usersCount, goalsCount, tasksCount, projectsCount, habitsCount, ideasCount, notesCount, calendarEventsCount, timeEntriesCount] = await Promise.all([
      prisma.user.count(),
      prisma.goal.count(),
      prisma.task.count(),
      prisma.project.count(),
      prisma.habit.count(),
      prisma.idea.count(),
      prisma.note.count(),
      prisma.calendarEvent.count(),
      prisma.timeEntry.count(),
    ]);

    const snapshot = await prisma.backupSnapshot.create({
      data: {
        type: 'SCHEDULED',
        status: 'COMPLETED',
        recordCounts: {
          users: usersCount,
          goals: goalsCount,
          tasks: tasksCount,
          projects: projectsCount,
          habits: habitsCount,
          ideas: ideasCount,
          notes: notesCount,
          calendarEvents: calendarEventsCount,
          timeEntries: timeEntriesCount,
        },
      },
    });

    logger?.info(
      { snapshotId: snapshot.id, recordCounts: snapshot.recordCounts },
      '[Backup] Scheduled backup snapshot record created successfully',
    );
  } catch (err) {
    logger?.error({ err }, '[Backup] Scheduled backup snapshot creation failed');
  }
}
