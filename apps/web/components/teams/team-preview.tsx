import { skillNeedsChoice, type TeamPlan } from '@crewfloor/shared';
import { nameOutcome, skillOutcome, type Choices } from './import-choices';
import { TeamBrowser, TeamRights, TeamText, Tick, toggled } from './team-text';

type Props = { plan: TeamPlan; choices: Choices; onChange: (next: Choices) => void };

function Item({
  title,
  outcome,
  children,
}: {
  title: string;
  outcome: string;
  children: React.ReactNode;
}) {
  return (
    <li
      className="flex flex-col gap-2 rounded-control border border-line p-3"
      data-team-item={title}
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-sm">{title}</strong>
        <span className="shrink-0 rounded-control border border-line px-2 py-0.5 text-xs">
          {outcome}
        </span>
      </div>
      {children}
    </li>
  );
}

function AgentItem({ item, choices, onChange }: Props & { item: TeamPlan['agents'][number] }) {
  const { agent } = item;
  const own = choices.ownPermissions.includes(agent.name);
  const rights = own ? item.own : item;
  const grant = (kind: 'mcp' | 'plugin', name: string) => {
    const same = (x: Choices['grants'][number]) =>
      x.agent === agent.name && x.kind === kind && x.name === name;
    const on = choices.grants.some(same);
    const rest = choices.grants.filter((x) => !same(x));
    return (
      <Tick
        key={`${kind}-${name}`}
        checked={on}
        onChange={(next) =>
          onChange({
            ...choices,
            grants: next ? [...rest, { agent: agent.name, kind, name }] : rest,
          })
        }
      >
        Let {item.newName} use your {kind === 'mcp' ? 'MCP server' : 'plugin'} {name}
      </Tick>
    );
  };
  const about = [
    agent.role,
    agent.department,
    agent.reportsTo && `reports to ${agent.reportsTo}`,
    [agent.runtime, item.model || 'default model', item.effort && `${item.effort} effort`]
      .filter(Boolean)
      .join(' '),
  ];
  return (
    <Item title={agent.name} outcome={nameOutcome(agent.name, item.newName)}>
      <div className="text-sm text-muted">{about.filter(Boolean).join(' · ')}</div>
      {item.fallback && (
        <div className="text-sm">
          The model or effort in the file is not available here, so the default is used.
        </div>
      )}
      {item.missing.length > 0 && (
        <div className="text-sm">Missing here: {item.missing.join(', ')}</div>
      )}
      <TeamText label={`Instructions of ${agent.name}`} text={agent.instructions} />
      {agent.subagents.map((sub) => (
        <TeamText
          key={sub.slug}
          label={`Subagent ${sub.slug}`}
          text={`${sub.description}\n\n${sub.instructions}`}
        />
      ))}
      <TeamRights
        permissions={rights.permissions}
        rules={rights.commandRules}
        file={{ permissions: agent.permissions, rules: agent.commandRules }}
      />
      <TeamBrowser browser={rights.browser} />
      {item.wider && (
        <Tick
          checked={own}
          onChange={(on) =>
            onChange({
              ...choices,
              ownPermissions: toggled(choices.ownPermissions, agent.name, on),
            })
          }
        >
          Use the permissions and commands from the file for {item.newName}
        </Tick>
      )}
      {item.mcpServers.filter((x) => x.id).map((x) => grant('mcp', x.name))}
      {item.plugins.filter((x) => x.id).map((x) => grant('plugin', x.name))}
    </Item>
  );
}

/** #190: everything a team file would add, in full, before anything is saved. */
export function TeamPreview(props: Props) {
  const { plan, choices, onChange } = props;
  return (
    <>
      <section>
        <h3 className="mb-2 text-sm">Agents</h3>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {plan.agents.map((item) => (
            <AgentItem key={item.agent.name} item={item} {...props} />
          ))}
        </ul>
      </section>
      {plan.skills.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm">Skills</h3>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {plan.skills.map((skill) => (
              <Item key={skill.name} title={skill.name} outcome={skillOutcome(skill, choices)}>
                {skill.runsCommands && (
                  <div className="alert" role="note">
                    This skill can run commands on your computer without asking.
                  </div>
                )}
                <TeamText label={`Text of ${skill.name}`} text={skill.content} />
                {skillNeedsChoice(skill) && (
                  <Tick
                    checked={choices.skills.includes(skill.name)}
                    onChange={(on) =>
                      onChange({ ...choices, skills: toggled(choices.skills, skill.name, on) })
                    }
                  >
                    {skill.state === 'different'
                      ? `Import it as ${skill.newName} instead of using yours`
                      : 'Import it anyway'}
                  </Tick>
                )}
              </Item>
            ))}
          </ul>
        </section>
      )}
      {plan.workflows.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm">Workflows</h3>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {plan.workflows.map(({ workflow, newName }) => (
              <Item
                key={workflow.name}
                title={workflow.name}
                outcome={nameOutcome(workflow.name, newName)}
              >
                <div className="text-sm text-muted">
                  Arrives turned off
                  {workflow.trigger && ` · starts on tasks in ${workflow.trigger.status}`}
                  {workflow.unattended && ' · works without asking you'}
                </div>
                {workflow.steps.flatMap((step) =>
                  step.targetKind === 'parallel'
                    ? (step.branches ?? []).map((b) => (
                        <TeamText
                          key={`${step.name}-${b.name}`}
                          label={`${step.name}, ${b.name} (${b.target})`}
                          text={b.promptTemplate}
                        />
                      ))
                    : [
                        <TeamText
                          key={step.name}
                          label={
                            step.targetKind === 'agent' || step.targetKind === 'role'
                              ? `${step.name} (${step.target})`
                              : step.name
                          }
                          text={
                            step.targetKind === 'merge_gate'
                              ? 'Merges the pull request under the project’s merge policy'
                              : step.targetKind === 'open_pr'
                                ? 'Pushes the branch and opens its pull request'
                                : step.promptTemplate || 'Chooses the next step by a label'
                          }
                        />,
                      ],
                )}
              </Item>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
