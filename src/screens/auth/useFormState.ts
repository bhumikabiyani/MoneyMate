import { useRef, useState } from 'react';

/** Creates a form controller once and re-renders whenever it reports a new state. */
export function useFormController<C extends { readonly state: object }>(
  create: (onChange: (state: C['state']) => void) => C
): [C, C['state']] {
  const [, setState] = useState<C['state'] | null>(null);
  const ref = useRef<C | null>(null);
  if (!ref.current) ref.current = create((s) => setState(s));
  return [ref.current, ref.current.state];
}
