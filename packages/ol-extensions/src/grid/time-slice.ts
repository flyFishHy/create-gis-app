export interface GridTimeSlice {
  pause(index: number): Promise<void> | undefined;
}

export function gridTimeSlice(signal?: AbortSignal): GridTimeSlice {
  let deadline = performance.now() + 6;
  const resume = async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    deadline = performance.now() + 6;
  };
  return {
    pause(index) {
      if (index % 512 !== 0) {
        return undefined;
      }
      signal?.throwIfAborted();
      return performance.now() < deadline ? undefined : resume();
    },
  };
}
