'use client';
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  mcpAppOptionsSchema,
  parseSalesforceServer,
  SALESFORCE_SERVERS,
  salesforceLogin,
  type McpAppOptions,
} from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { SelectField } from '../ui/select-field';
import type { McpServerRow } from './mcp-format';

/** What to add: servers of a new org, or more of one that is connected already (`sameOrgAs`). */
export type SalesforceChoice = {
  sameOrgAs: string | null;
  org: Pick<McpAppOptions, 'environment' | 'domain'>;
  servers: string[];
};
export const newSalesforce = (connected: McpServerRow | undefined): SalesforceChoice => ({
  sameOrgAs: connected?.id ?? null,
  org: { environment: 'production', domain: null },
  servers: connected ? [] : ['platform/sobject-reads'],
});

/** One entry of every connected org whose client this runner can open. */
export const salesforceOrgs = (servers: McpServerRow[], keyId: string | undefined) =>
  servers
    .filter((s) => s.app === 'salesforce' && s.accountLabel && s.clientKeyId === keyId)
    .filter((s, i, all) => all.findIndex((x) => x.accountLabel === s.accountLabel) === i);

function Servers({
  value,
  onChange,
  disabled,
}: {
  value: SalesforceChoice;
  onChange: (value: SalesforceChoice) => void;
  disabled: boolean;
}) {
  const [other, setOther] = useState('');
  const [error, setError] = useState('');
  const { sameOrgAs, org, servers } = value;
  const offered: string[] = SALESFORCE_SERVERS.map((x) => x.name);
  const setServer = (name: string, on: boolean) =>
    onChange({ ...value, servers: [...servers.filter((x) => x !== name), ...(on ? [name] : [])] });
  const addOther = () => {
    const parsed = parseSalesforceServer(other);
    if (!parsed)
      return setError('Paste a server URL from Salesforce Setup, or a name such as custom/orders');
    const next = [...servers.filter((x) => x !== parsed.server), parsed.server];
    // The address names the org; for one that is connected already, only the server counts.
    onChange({ ...value, org: (!sameOrgAs && parsed.org) || org, servers: next });
    setOther('');
    setError('');
  };
  return (
    <>
      <fieldset className="flex flex-col gap-2" disabled={disabled}>
        <legend className="mb-2 text-sm font-medium">Servers</legend>
        {SALESFORCE_SERVERS.map((x) => (
          <label key={x.name} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              aria-label={x.label}
              checked={servers.includes(x.name)}
              onChange={(e) => setServer(x.name, e.target.checked)}
            />
            <span>
              {x.label}
              <small className="block text-xs text-muted">{x.about}</small>
            </span>
          </label>
        ))}
        {servers
          .filter((x) => !offered.includes(x))
          .map((x) => (
            <span key={x} className="flex items-center gap-2 font-mono text-xs">
              {x}
              <button type="button" aria-label={`Remove ${x}`} onClick={() => setServer(x, false)}>
                <X size={13} />
              </button>
            </span>
          ))}
      </fieldset>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 [&>.field]:mb-0!">
          <Field label="Another server">
            <input
              className="font-mono text-xs"
              value={other}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setOther(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                addOther();
              }}
            />
          </Field>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !other.trim()}
          onClick={addOther}
        >
          <Plus size={14} /> Add server
        </Button>
      </div>
      <p className="subtle">
        The server URL from Salesforce Setup, or a name such as custom/orders. A URL with your My
        Domain also sets the sign-in page.
      </p>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Which org to sign in to, and which of its MCP servers to add (#174). */
export function SalesforceOrg({
  value,
  orgs,
  onChange,
  disabled,
}: {
  value: SalesforceChoice;
  orgs: McpServerRow[];
  onChange: (value: SalesforceChoice) => void;
  /** The entries exist already: their org and servers stay. */
  disabled: boolean;
}) {
  const { sameOrgAs, org } = value;
  const { environment } = mcpAppOptionsSchema.shape;
  return (
    <>
      <Field label="Org">
        <SelectField
          value={sameOrgAs ?? org.environment}
          disabled={disabled}
          onChange={(e) => {
            const kind = environment.safeParse(e.target.value);
            onChange(
              kind.success
                ? { ...value, sameOrgAs: null, org: { environment: kind.data!, domain: null } }
                : { ...value, sameOrgAs: e.target.value },
            );
          }}
        >
          {orgs.map((x) => (
            <option key={x.id} value={x.id}>
              {`${x.accountLabel ?? x.name} (already added)`}
            </option>
          ))}
          <option value="production">Production or Developer Edition</option>
          <option value="sandbox">Sandbox or scratch org</option>
        </SelectField>
      </Field>
      {!sameOrgAs && (
        <p className="subtle">
          {org.domain && (
            <>
              Signs in at {new URL(salesforceLogin(org as McpAppOptions)).host}.{' '}
              <button
                type="button"
                className="text-button teal"
                disabled={disabled}
                onClick={() => onChange({ ...value, org: { ...org, domain: null } })}
              >
                Use Salesforce&apos;s sign-in page
              </button>
              <br />
            </>
          )}
          {org.environment === 'sandbox'
            ? 'Salesforce does not charge for calls to a sandbox.'
            : 'Salesforce charges a production org for these calls by usage. Try a sandbox first.'}{' '}
          It allows 20 tool calls in 10 seconds.
        </p>
      )}
      <Servers value={value} onChange={onChange} disabled={disabled} />
    </>
  );
}
