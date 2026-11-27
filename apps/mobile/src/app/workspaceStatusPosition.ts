import { projectFilesStatusPosition } from '../projectFiles/projectFilesStatusPosition';

type Cursor = { row: number; column: number };
type Files = Parameters<typeof projectFilesStatusPosition>[0] & { open: boolean };

/** The status line's position field is the focused pane's own cursor. */
export function workspaceStatusPosition(filesFocused: boolean, files: Files, pane: string, transcriptCursor: Cursor, prompt: { line: number; column: number }) {
  if (filesFocused && files.open) return projectFilesStatusPosition(files);
  return pane === 'transcript' ? `${transcriptCursor.row + 1}:${transcriptCursor.column + 1}` : `${prompt.line}:${prompt.column}`;
}
