import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor


class PropagationCancelled(Exception):
    pass


class PropagationBusy(Exception):
    pass


def check_cancelled(cancelled):
    if cancelled is not None and cancelled.is_set():
        raise PropagationCancelled("Orbital sampling request was cancelled")


class SnapshotWork:
    """Keep bulk sampling out of the interactive API thread pool."""

    def __init__(self):
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="orbital-sampling")
        self.capacity = threading.BoundedSemaphore(4)
        self.lock = threading.RLock()
        self.cancellations = set()
        self.closed = False

    async def run(self, operation, disconnected):
        if await disconnected():
            raise PropagationCancelled("Client disconnected before sampling")
        if not self.capacity.acquire(blocking=False):
            raise PropagationBusy("Orbital sampling is busy. Retrying shortly.")
        cancelled = threading.Event()
        with self.lock:
            if self.closed:
                self.capacity.release()
                raise PropagationBusy("Orbital engine is stopping")
            self.cancellations.add(cancelled)
            try:
                future = self.executor.submit(operation, cancelled)
            except BaseException:
                self.cancellations.remove(cancelled)
                self.capacity.release()
                raise

        def finished(_):
            with self.lock:
                self.cancellations.discard(cancelled)
            self.capacity.release()

        future.add_done_callback(finished)
        result = asyncio.wrap_future(future)
        try:
            while True:
                done, _ = await asyncio.wait([result], timeout=0.05)
                if done:
                    return result.result()
                if await disconnected():
                    raise PropagationCancelled("Client disconnected during sampling")
        finally:
            cancelled.set()
            result.cancel()

    def close(self):
        with self.lock:
            self.closed = True
            for cancelled in self.cancellations:
                cancelled.set()
        self.executor.shutdown(wait=True, cancel_futures=True)
