import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { OrbitalController } from './orbital-controller';
import type { OrbitalInput, OrbitalOutput } from './orbital-controller';

export function useOrbitalData(input: Omit<OrbitalInput, 'timestamp'>, clock: MutableRefObject<number>, onRevisionMismatch: () => void) {
  const latest = useRef(input); latest.current = input;
  const revisionCallback = useRef(onRevisionMismatch); revisionCallback.current = onRevisionMismatch;
  const controller = useRef<OrbitalController | null>(null);
  const [data, setData] = useState<OrbitalOutput>({ snapshot: null, reading: null,
    bufferError: '', readingError: '', readingBusy: false, readingGeneration: null });

  useEffect(() => {
    const client = new OrbitalController(setData, () => revisionCallback.current());
    controller.current = client;
    const update = () => client.update({ ...latest.current, timestamp: clock.current });
    update();
    const timer = setInterval(update, 200);
    return () => { clearInterval(timer); client.dispose(); controller.current = null; };
  }, [clock]);

  useEffect(() => {
    controller.current?.update({ ...input, timestamp: clock.current });
  }, [input.selected, input.revision, input.generation, input.playing, input.speed,
    input.observer.lat, input.observer.lon, input.observer.elevation_m, input.satelliteIds, clock]);

  return data;
}
