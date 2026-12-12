import { useMemo, useRef, useState } from 'react';
import { HistoryPublicationAuthority } from '../gateway/historyPublicationAuthority';
import { useAsyncGatewayQuestions } from '../gateway/useAsyncGatewayQuestions';
import type { useGatewaySubmission } from '../gateway/useGatewaySubmission';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const NO_MESSAGES: WorkspaceMessage[] = [];

/**
 * Local UI fixtures never reach the Gateway, so its async question owner never
 * sees their rows. This owner observes fixture rows only when one of them
 * carries an async question. It has no endpoint, so drafts are not stored, and
 * it stays disconnected, so an answer can never be dispatched. Ordinary
 * launches and fixtures without a question (including the 16 ms stress modes)
 * observe no rows and keep the Gateway's owner.
 */
export function useFixtureAsyncQuestions(fixtureMessages: WorkspaceMessage[] | undefined) {
  const [authority] = useState(() => ({ current: new HistoryPublicationAuthority(true) }));
  const submit = useRef<ReturnType<typeof useGatewaySubmission>>(async () => false);
  const owns = useMemo(() => Boolean(fixtureMessages?.some(message => message.asyncQuestion)), [fixtureMessages]);
  const questions = useAsyncGatewayQuestions({
    messages: owns ? fixtureMessages! : NO_MESSAGES, endpoint: '', status: 'disconnected',
    authority, submit,
  });
  return owns ? questions : null;
}
