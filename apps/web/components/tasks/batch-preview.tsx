'use client';
import { taskPriorityLabels, type TaskPriority } from '@crewfloor/shared';
import { taskKey } from './task-key';
import { TaskLink } from './task-link';
import { PriorityIcon } from './task-priority';

type Row = Record<string, any>;

export const skipReasons: Record<string, string> = {
  done: 'already done',
  excluded: 'has a hold label',
  in_review: 'waiting for your review',
  in_batch: 'in another batch',
  already_ran: 'already ran this way',
  cancelled: 'batch cancelled',
  stopped: 'workflow stopped',
};

/** #227: the priority that decides the order, when the task has one. */
const itemPriority = (item: Row) =>
  item.priority !== 'none' && (
    <>
      {' · '}
      <PriorityIcon priority={item.priority} /> {taskPriorityLabels[item.priority as TaskPriority]}
    </>
  );

/** #226: opens the task over the dialog; its number leads when its tracker has one. */
const itemName = (item: Row) => {
  const task = { id: item.taskId, externalUrl: item.url };
  if (!taskKey(task)) return <TaskLink task={task}>{item.title}</TaskLink>;
  return (
    <>
      <TaskLink task={task} /> {item.title}
    </>
  );
};

/** The draft batch: the start order (dependencies first, then priority) and the skipped tasks with the reason. */
export function BatchPreview({ batch }: { batch: Row }) {
  const queued = batch.items.filter((x: Row) => x.status === 'pending');
  const skipped = batch.items.filter((x: Row) => x.status === 'skipped');
  return (
    <div className="flex flex-col gap-3 text-label">
      <p className="text-muted">
        {queued.length} to run, up to {batch.parallelism} at a time · {skipped.length} skipped
        {batch.rolling && ' · new matching tasks join as they arrive'}
        {batch.max_tasks &&
          ` · stops after ${batch.max_tasks} task${batch.max_tasks === 1 ? '' : 's'}`}
      </p>
      <ol aria-label="Start order" className="flex list-decimal flex-col gap-1 pl-5">
        {queued.map((item: Row) => (
          <li key={item.taskId}>
            {itemName(item)}
            {itemPriority(item)}
          </li>
        ))}
      </ol>
      {skipped.length > 0 && (
        <ul aria-label="Skipped" className="flex flex-col gap-1 text-muted">
          {skipped.map((item: Row) => (
            <li key={item.taskId}>
              {itemName(item)}:{' '}
              {item.reason === 'excluded' && batch.exclude_labels?.length
                ? `labelled ${batch.exclude_labels.join(' or ')}`
                : (skipReasons[item.reason] ?? item.reason)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
