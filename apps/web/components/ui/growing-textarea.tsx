import { cn } from './utils';

/**
 * A controlled textarea as tall as its text, up to half the window; then it scrolls. `.grow-input`
 * in globals.css keeps an invisible copy of the text behind it, which sets the height.
 */
export function GrowingTextarea({ className, hidden, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <span className={cn('grow-input', className)} data-text={props.value} hidden={hidden}>
      <textarea {...props} />
    </span>
  );
}
