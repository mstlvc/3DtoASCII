export interface ActiveMediaDrawable {
  source: HTMLImageElement | HTMLVideoElement;
  width: number;
  height: number;
}

function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function waitForVideoReady(vid: HTMLVideoElement, signal?: AbortSignal, timeoutMs = 15000): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Superseded media load", "AbortError"));
  }
  if (vid.readyState >= 2 && vid.videoWidth > 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for video frame."));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      vid.removeEventListener("loadeddata", onLoaded);
      vid.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    const onLoaded = () => {
      cleanup();
      if (vid.videoWidth > 0) {
        resolve();
      } else {
        reject(new Error("File contains no video stream."));
      }
    };
    const onError = () => {
      cleanup();
      reject(new Error("Could not decode video stream."));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException("Superseded media load", "AbortError"));
    };
    vid.addEventListener("loadeddata", onLoaded);
    vid.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function awaitWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  timeoutMs?: number,
  timeoutMsg = "Timed out waiting for media."
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Superseded media load", "AbortError"));
  }
  if (!signal && !timeoutMs) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = timeoutMs
      ? setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          reject(new Error(timeoutMsg));
        }, timeoutMs)
      : null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException("Superseded media load", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        cleanup();
        resolve(val);
      },
      (err) => {
        cleanup();
        reject(err);
      }
    );
  });
}

function disposeTempVideo(vid: HTMLVideoElement, stream: MediaStream | null, url: string | null): void {
  vid.pause();
  vid.srcObject = null;
  if (url !== null) {
    vid.removeAttribute("src");
    vid.load();
    URL.revokeObjectURL(url);
  }
  stopStream(stream);
}

export class MediaSourceController {
  private image: HTMLImageElement | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private streamEndCleanup: (() => void) | null = null;
  private objectUrl: string | null = null;
  private loadToken = 0;
  private pendingAborts = new Set<() => void>();

  getVideo(): HTMLVideoElement | null {
    return this.video;
  }

  getActive(): ActiveMediaDrawable | null {
    if (this.video && this.video.readyState >= 2 && this.video.videoWidth > 0) {
      return {
        source: this.video,
        width: this.video.videoWidth,
        height: this.video.videoHeight,
      };
    }
    if (this.image && this.image.complete && this.image.naturalWidth > 0) {
      return {
        source: this.image,
        width: this.image.naturalWidth,
        height: this.image.naturalHeight,
      };
    }
    return null;
  }

  private stillCurrent(token: number, isCurrent?: () => boolean): boolean {
    return token === this.loadToken && (isCurrent ? isCurrent() : true);
  }

  private beginPending(): { token: number; controller: AbortController; done: () => void } {
    this.cancelPending();
    const token = this.loadToken;
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.pendingAborts.add(abort);
    return {
      token,
      controller,
      done: () => {
        this.pendingAborts.delete(abort);
      },
    };
  }

  cancelPending(): void {
    this.loadToken++;
    const toAbort = Array.from(this.pendingAborts);
    this.pendingAborts.clear();
    for (const abort of toAbort) {
      abort();
    }
  }

  async loadImageFile(file: File | Blob, label?: string, isCurrent?: () => boolean): Promise<string> {
    const { token, controller, done } = this.beginPending();
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.crossOrigin = "anonymous";
    let cleaned = false;
    const cleanupOnce = () => {
      if (cleaned) return;
      cleaned = true;
      img.onload = null;
      img.onerror = null;
      img.src = "";
      URL.revokeObjectURL(url);
    };

    try {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          cleanupOnce();
          reject(new DOMException("Superseded media load", "AbortError"));
        };
        controller.signal.addEventListener("abort", onAbort, { once: true });
        img.onload = () => {
          controller.signal.removeEventListener("abort", onAbort);
          if (controller.signal.aborted) {
            onAbort();
            return;
          }
          if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
            reject(new Error("Image has zero dimensions."));
            return;
          }
          resolve();
        };
        img.onerror = () => {
          controller.signal.removeEventListener("abort", onAbort);
          if (controller.signal.aborted) {
            onAbort();
            return;
          }
          reject(new Error("Could not decode image file."));
        };
        img.src = url;
      });
    } catch (err) {
      done();
      cleanupOnce();
      throw err;
    }
    done();

    if (!this.stillCurrent(token, isCurrent)) {
      cleanupOnce();
      throw new DOMException("Superseded media load", "AbortError");
    }

    this.releaseCurrent();
    this.image = img;
    this.objectUrl = url;
    return label ?? (file instanceof File ? file.name : "pasted-image.png");
  }

  async loadVideoFile(file: File, isCurrent?: () => boolean, shouldPlay = () => true): Promise<string> {
    const { token, controller, done } = this.beginPending();
    const url = URL.createObjectURL(file);
    const vid = document.createElement("video");
    vid.loop = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.crossOrigin = "anonymous";
    vid.preload = "auto";
    vid.src = url;

    try {
      let playPromise = shouldPlay() ? vid.play().catch(() => {}) : undefined;
      await waitForVideoReady(vid, controller.signal);
      // Motion may have been resumed while the first frame was loading.
      if (!playPromise && shouldPlay()) playPromise = vid.play().catch(() => {});
      if (playPromise) {
        await awaitWithAbort(playPromise, controller.signal, 15000, "Timed out starting video playback.");
      }
    } catch (err) {
      done();
      disposeTempVideo(vid, null, url);
      throw err;
    }
    done();

    if (!this.stillCurrent(token, isCurrent)) {
      disposeTempVideo(vid, null, url);
      throw new DOMException("Superseded media load", "AbortError");
    }

    this.releaseCurrent();
    this.video = vid;
    this.objectUrl = url;
    return file.name;
  }

  async startWebcam(isCurrent?: () => boolean, onEnded?: () => void): Promise<string> {
    const { token, controller, done } = this.beginPending();
    if (!navigator.mediaDevices?.getUserMedia) {
      done();
      throw new Error("Webcam API is unavailable in this browser.");
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: false,
      });
    } catch (err) {
      done();
      if (controller.signal.aborted || !this.stillCurrent(token, isCurrent)) {
        throw new DOMException("Superseded webcam request", "AbortError");
      }
      throw err;
    }

    if (controller.signal.aborted || !this.stillCurrent(token, isCurrent)) {
      done();
      stopStream(stream);
      throw new DOMException("Superseded webcam request", "AbortError");
    }

    const vid = document.createElement("video");
    vid.srcObject = stream;
    vid.muted = true;
    vid.playsInline = true;

    let cleaned = false;
    const cleanupOnce = () => {
      if (cleaned) return;
      cleaned = true;
      controller.signal.removeEventListener("abort", cleanupOnce);
      disposeTempVideo(vid, stream, null);
    };
    controller.signal.addEventListener("abort", cleanupOnce, { once: true });

    try {
      await awaitWithAbort(vid.play(), controller.signal, 15000, "Timed out starting webcam stream.");
      await waitForVideoReady(vid, controller.signal);
    } catch (err) {
      done();
      cleanupOnce();
      throw err instanceof Error ? err : new Error("Could not start webcam stream.");
    }

    controller.signal.removeEventListener("abort", cleanupOnce);
    done();

    if (!this.stillCurrent(token, isCurrent)) {
      cleanupOnce();
      throw new DOMException("Superseded webcam request", "AbortError");
    }

    this.releaseCurrent();
    this.stream = stream;
    this.video = vid;
    if (onEnded) {
      const tracks = stream.getVideoTracks();
      const handleEnded = () => {
        if (this.stream !== stream) return;
        this.releaseCurrent();
        onEnded();
      };
      for (const tr of tracks) {
        tr.addEventListener("ended", handleEnded, { once: true });
      }
      this.streamEndCleanup = () => {
        for (const tr of tracks) {
          tr.removeEventListener("ended", handleEnded);
        }
      };
    }
    return "Webcam";
  }

  releaseIfWebcam(): void {
    if (this.stream !== null) {
      this.releaseCurrent();
    }
  }

  private releaseCurrent(): void {
    if (this.streamEndCleanup) {
      this.streamEndCleanup();
      this.streamEndCleanup = null;
    }
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video.removeAttribute("src");
      this.video.load();
      this.video = null;
    }
    stopStream(this.stream);
    this.stream = null;
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.image = null;
  }

  clear(): void {
    this.cancelPending();
    this.releaseCurrent();
  }
}
