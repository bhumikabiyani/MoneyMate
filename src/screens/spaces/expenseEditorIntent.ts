import type { EditableExpense } from '../../services/financialInputs';
import { RequestGate } from '../../utils/latestLoad';

/** Editor intent is narrower than the workspace snapshot: two taps can share one snapshot. */
export function createExpenseEditorIntent() {
  const gate = new RequestGate();
  return {
    cancel: () => gate.invalidate(),
    async open(id: string, { read, isCurrent, show, fail }: {
      read(): Promise<EditableExpense>;
      isCurrent(): boolean;
      show(expense: EditableExpense): void;
      fail(error: unknown): void;
    }) {
      const intent = gate.begin(id);
      const canPublish = () => gate.isCurrent(intent) && isCurrent();
      try {
        const expense = await read();
        if (canPublish()) show(expense);
      } catch (error) {
        if (canPublish()) fail(error);
      }
    },
  };
}
