import { expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ saved: [] as string[], execAsync: async () => {}, runAsync: async (_sql: string, key: string) => { await Promise.resolve(); db.saved.push(key); }, getFirstAsync: async () => null, getAllAsync: async () => [] }));
vi.mock('expo-sqlite', () => ({ openDatabaseAsync: async () => db }));
vi.mock('../../modules/vimicate-persistence-activity', () => ({ withPersistenceActivity: (task: () => Promise<void>) => task() }));
import { saveValuePaced } from './pacedValues';
import { PacedWrites, registerPacedWriter } from './pacedWrites';
import { saveValue, setWorkspacePersistenceActive, workspaceWritesSettled } from './workspaceStore';

it('saves everything that waits when the app leaves the screen, although the background follows at once', async () => {
  setWorkspacePersistenceActive(true);
  const threads = new PacedWrites<string>((key, value) => { void saveValue(key, value); }); registerPacedWriter(threads);
  saveValuePaced('unread', () => 'list'); saveValuePaced('activity', () => 'list'); threads.later('one', 'rows'); threads.later('two', 'rows');
  setWorkspacePersistenceActive(false);
  setWorkspacePersistenceActive(false);
  await workspaceWritesSettled();
  expect(db.saved.sort()).toEqual(['activity', 'one', 'two', 'unread']);
});
