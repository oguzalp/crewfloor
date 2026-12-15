/** The per-workflow autonomous-loop switch: steps never wait for a person while it is on. */
export function UnattendedField(props: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-3.5 accent-accent"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>
        Run unattended (autonomous loop)
        <small className="block text-xs text-muted">
          Steps never wait for you: agents decide instead of asking questions, permissions set to
          Ask are refused, and a step that ends without its verdict is asked to finish in the same
          session.
        </small>
      </span>
    </label>
  );
}
