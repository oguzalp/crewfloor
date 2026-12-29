'use client';
import { useState } from 'react';
import { SelectField } from '../ui/select-field';
import { Field } from './common';
import { projectChoice, type ProjectChoice } from './lib/project-scope';
import { findProject } from './lib/snapshot';
import { useWorkspace } from './workspace';

type Choice = ProjectChoice & { pick: (id: string) => void };

/** The project a form works in; the top bar decides it, and only "All projects" leaves a choice. */
export function useProjectChoice(fixed?: string | null): Choice {
  const { snapshot, selectedProject } = useWorkspace();
  const [picked, pick] = useState('');
  return { ...projectChoice(snapshot.projects, selectedProject, picked, fixed), pick };
}

export function ProjectSelect({
  choice,
  name,
  className,
}: {
  choice: Choice;
  name?: string;
  className?: string;
}) {
  const { snapshot } = useWorkspace();
  return (
    <SelectField
      aria-label="Project"
      name={name}
      className={className}
      value={choice.id}
      onChange={(e) => choice.pick(e.target.value)}
    >
      {!choice.id && <option value="">Choose a project</option>}
      {snapshot.projects.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </SelectField>
  );
}

/** Names the project when it is known, else asks for it. */
export function ProjectField({
  choice,
  name,
  label = 'Project',
  hint = 'The project chosen in the top bar.',
}: {
  choice: Choice;
  name?: string;
  label?: string;
  /** Where a known project comes from. */
  hint?: string;
}) {
  const { snapshot } = useWorkspace();
  if (!choice.known)
    return (
      <Field label={label}>
        <ProjectSelect choice={choice} name={name} />
      </Field>
    );
  return (
    <Field label={label} hint={hint}>
      {name && <input type="hidden" name={name} value={choice.id} />}
      <output aria-label="Project" className="text-sm">
        {findProject(snapshot, choice.id)?.name}
      </output>
    </Field>
  );
}

/** ProjectField for forms read with FormData; check it with `projectFromForm`. */
export function FormProjectField({ fixed, hint }: { fixed?: string | null; hint?: string }) {
  return <ProjectField name="projectId" choice={useProjectChoice(fixed)} hint={hint} />;
}
