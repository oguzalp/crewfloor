'use client';
import * as SelectPrimitive from '@radix-ui/react-select';
import { ChevronDown } from 'lucide-react';
import { Children, Fragment, isValidElement, useState } from 'react';
import { Select, SelectContent, SelectItem } from './select';
import { cn } from './utils';

/*
 * SelectField (#189): a drop-in replacement for a native <select> that renders
 * the token-styled Radix Select instead of the operating system's menu. It
 * takes the same children (<option>, <optgroup>) and the same value /
 * defaultValue / onChange / name / required / disabled props, so call sites
 * only swap the tag. Radix forbids an empty item value, so "" maps to a
 * sentinel internally and back again in onChange and the submitted form value.
 */
const EMPTY = '__crewfloor_empty__';
const toRadix = (v: string) => (v === '' ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? '' : v);

type Option = { value: string; label: React.ReactNode; text: string; disabled?: boolean };
type Group = { label?: string; options: Option[] };

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** Flattens <option>/<optgroup> children, including fragments and arrays. */
function readGroups(children: React.ReactNode): Group[] {
  const groups: Group[] = [{ options: [] }];
  const visit = (node: React.ReactNode, group: Group) => {
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, any>>(child)) return;
      if (child.type === Fragment) return visit(child.props.children, group);
      if (child.type === 'optgroup') {
        const g: Group = { label: child.props.label, options: [] };
        groups.push(g);
        return visit(child.props.children, g);
      }
      if (child.type === 'option') {
        const text = textOf(child.props.children);
        group.options.push({
          value: String(child.props.value ?? text),
          label: child.props.children,
          text,
          disabled: child.props.disabled,
        });
      }
    });
  };
  visit(children, groups[0]);
  return groups.filter((g) => g.options.length);
}

export type SelectFieldChange = { target: { value: string; name?: string } };

export function SelectField({
  value,
  defaultValue,
  onChange,
  name,
  required,
  disabled,
  className,
  children,
  id,
  title,
  ...aria
}: {
  value?: string | number | null;
  defaultValue?: string | number;
  onChange?: (event: SelectFieldChange) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  children?: React.ReactNode;
  id?: string;
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}) {
  const groups = readGroups(children);
  const options = groups.flatMap((g) => g.options);
  // A native select with no value shows its first option; keep that.
  const first = options.find((o) => !o.disabled)?.value ?? '';
  const controlled = value !== undefined;
  const [inner, setInner] = useState(String(defaultValue ?? first));
  const current = controlled ? String(value ?? '') : inner;
  const selected = options.find((o) => o.value === current);
  return (
    <Select
      value={toRadix(current)}
      onValueChange={(v) => {
        const next = fromRadix(v);
        if (!controlled) setInner(next);
        onChange?.({ target: { value: next, name } });
      }}
      required={required}
      disabled={disabled}
    >
      {name && <input type="hidden" name={name} value={current} />}
      <SelectPrimitive.Trigger
        id={id}
        title={title}
        className={cn('select-trigger', className)}
        data-value={current}
        {...aria}
      >
        <span className="truncate">{selected ? selected.label : ''}</span>
        <SelectPrimitive.Icon className="shrink-0 text-muted">
          <ChevronDown size={14} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectContent>
        {groups.map((g, i) => (
          <SelectPrimitive.Group key={g.label ?? i}>
            {g.label && (
              <SelectPrimitive.Label className="select-label">{g.label}</SelectPrimitive.Label>
            )}
            {g.options.map((o) => (
              <SelectItem
                key={o.value}
                value={toRadix(o.value)}
                disabled={o.disabled}
                textValue={o.text}
                data-value={o.value}
              >
                {o.label}
              </SelectItem>
            ))}
          </SelectPrimitive.Group>
        ))}
      </SelectContent>
    </Select>
  );
}
