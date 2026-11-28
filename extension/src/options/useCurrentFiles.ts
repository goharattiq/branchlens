import { useEffect, useState } from 'react';
import { onCurrentFiles, readCurrentFiles, type CurrentFiles } from '../lib/currentFiles';

/** The comparison open in the review tab (null when none), updated live. */
export function useCurrentFiles(): CurrentFiles | null {
  const [current, setCurrent] = useState<CurrentFiles | null>(null);
  useEffect(() => {
    let alive = true;
    let pushed = false;
    void readCurrentFiles().then((v) => { if (alive && !pushed) setCurrent(v); });
    const off = onCurrentFiles((v) => { pushed = true; setCurrent(v); });
    return () => { alive = false; off(); };
  }, []);
  return current;
}
