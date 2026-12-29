import { describe, expect, it } from 'vitest';
import { taskTemplateSteps } from './template-steps';

describe('the steps of a Task template (Templates Review 3 M12)', () => {
  const linked = (steps: string[]) => ({ kind: 'TASK' as const, id: 'x', name: 'Fake', steps });

  it('takes those of the task template it stands for', () => {
    expect(
      taskTemplateSteps({ linkedTemplate: linked(['Confirm hours', 'Approve']), body: 'Other' }),
    ).toEqual(['Confirm hours', 'Approve']);
  });

  it('else reads its own content, one step on each line', () => {
    const steps = ['Confirm hours', 'Ask the client'];
    expect(taskTemplateSteps({ linkedTemplate: null, body: steps.join('\n\n') })).toEqual(steps);
    expect(
      taskTemplateSteps({
        linkedTemplate: linked([]),
        body: '<ul><li>Confirm hours</li><li>Ask the client</li></ul>',
      }),
    ).toEqual(steps);
  });
});
