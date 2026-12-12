export type VoiceCommand = { kind: 'start' } | { kind: 'end' } | { kind: 'show' } | { kind: 'usage' };
export const VOICE_USAGE = 'usage: :voice | :voice show | :voice end';

/** `:voice` starts a call in the selected thread; `:voice show` goes to the call's thread; `:voice end` ends the call. */
export function parseVoiceCommand(input: string): VoiceCommand | null {
  const [name = '', ...rest] = input.trim().split(/\s+/u);
  if (name.toLocaleLowerCase() !== ':voice') return null;
  if (rest.length === 0) return { kind: 'start' };
  const [argument = ''] = rest;
  if (rest.length === 1 && ['end', 'stop', 'off'].includes(argument.toLocaleLowerCase())) return { kind: 'end' };
  if (rest.length === 1 && argument.toLocaleLowerCase() === 'show') return { kind: 'show' };
  return { kind: 'usage' };
}
