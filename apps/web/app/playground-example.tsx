import type { GenerateInput, Operation } from '@media-router/contracts';
import { ExampleDisclosure } from './playground-example-disclosure';
import { playgroundExamples } from './playground-example-data';

export {
  adaptExampleInputForOperation,
  getPlaygroundExample,
  playgroundExamples,
  type PlaygroundExampleEntry,
  type PlaygroundExampleMediaKind,
} from './playground-example-data';

export function PlaygroundExample({
  modelId,
  operation,
  onLoad,
  onTryStarterPrompt,
  disabled,
}: {
  modelId: string;
  operation: Operation;
  onLoad: (input: GenerateInput['input']) => void;
  onTryStarterPrompt?: (prompt: string) => void;
  disabled?: boolean;
}) {
  // Only attach media or a verified example label to its original operation.
  const example = playgroundExamples[`${modelId}:${operation}`];
  if (!example) return null;
  return (
    <ExampleDisclosure
      key={`${modelId}:${operation}`}
      example={example}
      onLoad={onLoad}
      onTryStarterPrompt={onTryStarterPrompt}
      disabled={disabled}
    />
  );
}
