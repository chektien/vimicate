import type { ReactNode } from 'react';
import { AsyncQuestionProvider } from '../questions/AsyncQuestionContext';
import { QuestionProvider } from '../questions/QuestionContext';
import { QueuedPromptProvider } from './QueuedPromptContext';
import type { useGatewayWorkspace } from '../gateway/useGatewayWorkspace';
import { TranscriptHistoryRecoveryContext } from './TranscriptHistoryRecoveryNotice';

export function TranscriptActionsProvider({ gateway, children }: {
  gateway: Pick<ReturnType<typeof useGatewayWorkspace>, 'questions' | 'asyncQuestions' | 'queuedPrompts'> & Partial<Pick<ReturnType<typeof useGatewayWorkspace>, 'latestHistoryRecovery'>>; children: ReactNode;
}) {
  return <QueuedPromptProvider value={gateway.queuedPrompts ?? null}><AsyncQuestionProvider value={gateway.asyncQuestions}>
    <QuestionProvider value={gateway.questions}><TranscriptHistoryRecoveryContext value={gateway.latestHistoryRecovery ?? null}>{children}</TranscriptHistoryRecoveryContext></QuestionProvider>
  </AsyncQuestionProvider></QueuedPromptProvider>;
}
