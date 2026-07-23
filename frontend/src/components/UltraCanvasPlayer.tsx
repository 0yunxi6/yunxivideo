import { useCallback, useEffect, useRef, useState } from "react";
import {
  Maximize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";

interface UltraCanvasPlayerProps {
  src: string;
  format: "hls" | "mp4" | "other";
  targetWidth?: number;
  targetHeight?: number;
  onTimeUpdate?: (positionSec: number, durationSec: number) => void;
  onEnded?: () => void;
}

type PlayerStatus = "loading" | "ready" | "error";
type RendererLabel = "WebGL 超分" | "Canvas 2D";
type VideoFrameMetadata = {
  mediaTime?: number;
  presentedFrames?: number;
  width?: number;
  height?: number;
};
type VideoFrameCallback = (
  now: DOMHighResTimeStamp,
  metadata: VideoFrameMetadata,
) => void;
type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: VideoFrameCallback) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};
type Canvas2DContext = CanvasRenderingContext2D & {
  imageSmoothingQuality?: "low" | "medium" | "high";
};
type OutputSize = {
  width: number;
  height: number;
};
type WebGL = WebGLRenderingContext | WebGL2RenderingContext;
type HlsConstructor = typeof import("hls.js").default;
type HlsInstance = InstanceType<HlsConstructor>;
type HlsLevels = HlsInstance["levels"];
type HlsWithQualityGuard = HlsInstance & {
  __vipQualityGuardTimer?: number | null;
};

const MIN_CANVAS_SIZE = 2;

function evenPixel(value: number, maxValue: number) {
  const rounded = Math.min(maxValue, Math.max(MIN_CANVAS_SIZE, Math.round(value)));
  return rounded % 2 === 0 ? rounded : Math.max(MIN_CANVAS_SIZE, rounded - 1);
}

function calculateAdaptiveOutputSize(
  sourceWidth: number,
  sourceHeight: number,
  maxWidth: number,
  maxHeight: number,
): OutputSize {
  const safeMaxWidth = evenPixel(maxWidth || 3840, Number.MAX_SAFE_INTEGER);
  const safeMaxHeight = evenPixel(maxHeight || 2160, Number.MAX_SAFE_INTEGER);

  if (!sourceWidth || !sourceHeight) {
    return { width: safeMaxWidth, height: safeMaxHeight };
  }

  const sourceRatio = sourceWidth / sourceHeight;
  if (!Number.isFinite(sourceRatio) || sourceRatio <= 0) {
    return { width: safeMaxWidth, height: safeMaxHeight };
  }

  let width = safeMaxWidth;
  let height = width / sourceRatio;
  if (height > safeMaxHeight) {
    height = safeMaxHeight;
    width = height * sourceRatio;
  }

  return {
    width: evenPixel(width, safeMaxWidth),
    height: evenPixel(height, safeMaxHeight),
  };
}

const VERTEX_SHADER_SOURCE = `
attribute vec2 a_position;
attribute vec2 a_texCoord;
varying vec2 v_texCoord;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}
`;

function createFragmentShaderSource(precision: "highp" | "mediump") {
  return `
precision ${precision} float;

uniform sampler2D u_image;
uniform vec2 u_texel;
uniform float u_sharpness;
uniform float u_saturation;
uniform float u_contrast;
uniform float u_brightness;
varying vec2 v_texCoord;

vec3 sampleVideo(vec2 offset) {
  return texture2D(u_image, v_texCoord + offset * u_texel).rgb;
}

void main() {
  vec3 center = sampleVideo(vec2(0.0));
  vec3 left = sampleVideo(vec2(-1.0, 0.0));
  vec3 right = sampleVideo(vec2(1.0, 0.0));
  vec3 up = sampleVideo(vec2(0.0, -1.0));
  vec3 down = sampleVideo(vec2(0.0, 1.0));
  vec3 diagA = sampleVideo(vec2(-1.0, -1.0));
  vec3 diagB = sampleVideo(vec2(1.0, -1.0));
  vec3 diagC = sampleVideo(vec2(-1.0, 1.0));
  vec3 diagD = sampleVideo(vec2(1.0, 1.0));

  vec3 soft = (left + right + up + down) * 0.125 + (diagA + diagB + diagC + diagD) * 0.0625 + center * 0.25;
  vec3 detail = center - soft;
  vec3 color = center + detail * u_sharpness;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));

  color = mix(vec3(luma), color, u_saturation);
  color = (color - 0.5) * u_contrast + 0.5;
  color += vec3(u_brightness);

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;
}

interface WebGLRenderer {
  gl: WebGL;
  texture: WebGLTexture;
  sourceSizeLocation: WebGLUniformLocation | null;
  sharpnessLocation: WebGLUniformLocation | null;
  saturationLocation: WebGLUniformLocation | null;
  contrastLocation: WebGLUniformLocation | null;
  brightnessLocation: WebGLUniformLocation | null;
  draw: (video: HTMLVideoElement, width: number, height: number) => void;
  dispose: () => void;
}

function bestLevelIndex(levels: HlsLevels) {
  let best = 0;
  for (let i = 1; i < levels.length; i += 1) {
    const current = levels[i];
    const previous = levels[best];
    const currentScore =
      (current.height || 0) * 1_000_000_000 +
      (current.width || 0) * 1_000_000 +
      (current.bitrate || 0);
    const previousScore =
      (previous.height || 0) * 1_000_000_000 +
      (previous.width || 0) * 1_000_000 +
      (previous.bitrate || 0);
    if (currentScore > previousScore) best = i;
  }
  return best;
}

function lockHighestLevel(hls: HlsInstance) {
  if (!hls.levels.length) return;
  const best = bestLevelIndex(hls.levels);
  const level = hls.levels[best];
  hls.autoLevelCapping = -1;
  hls.startLevel = best;
  hls.nextAutoLevel = best;
  hls.nextLoadLevel = best;
  hls.loadLevel = best;
  hls.currentLevel = best;
  if (level?.bitrate) {
    hls.bandwidthEstimate = Math.max(80_000_000, level.bitrate * 6);
  }
}

async function requestPlayback(video: HTMLVideoElement, allowMutedFallback: boolean) {
  try {
    await video.play();
    return true;
  } catch {
    if (!allowMutedFallback || video.muted) return false;
    video.muted = true;
    try {
      await video.play();
      return true;
    } catch {
      return false;
    }
  }
}

function startHighestLevelGuard(hls: HlsWithQualityGuard) {
  if (hls.__vipQualityGuardTimer) return;
  hls.__vipQualityGuardTimer = window.setInterval(() => {
    if (!hls.levels.length) return;
    const best = bestLevelIndex(hls.levels);
    if (
      hls.autoLevelCapping !== -1 ||
      hls.loadLevel !== best ||
      hls.nextLoadLevel !== best ||
      (hls.currentLevel > -1 && hls.currentLevel !== best)
    ) {
      lockHighestLevel(hls);
    }
  }, 1200);
}

function stopHighestLevelGuard(hls: HlsWithQualityGuard | null) {
  if (!hls?.__vipQualityGuardTimer) return;
  window.clearInterval(hls.__vipQualityGuardTimer);
  hls.__vipQualityGuardTimer = null;
}

function compileShader(gl: WebGL, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGL) {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
  const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
    ?.precision
    ? "highp"
    : "mediump";
  const fragmentShader = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    createFragmentShaderSource(precision),
  );
  if (!vertexShader || !fragmentShader) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function createWebGLRenderer(canvas: HTMLCanvasElement): WebGLRenderer | null {
  const gl =
    canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: false,
      premultipliedAlpha: false,
    }) ||
    canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: false,
      premultipliedAlpha: false,
    });

  if (!gl) return null;
  const program = createProgram(gl);
  const texture = gl.createTexture();
  const positionBuffer = gl.createBuffer();
  const texCoordBuffer = gl.createBuffer();
  if (!program || !texture || !positionBuffer || !texCoordBuffer) return null;

  const positionLocation = gl.getAttribLocation(program, "a_position");
  const texCoordLocation = gl.getAttribLocation(program, "a_texCoord");
  const imageLocation = gl.getUniformLocation(program, "u_image");
  const sourceSizeLocation = gl.getUniformLocation(program, "u_texel");
  const sharpnessLocation = gl.getUniformLocation(program, "u_sharpness");
  const saturationLocation = gl.getUniformLocation(program, "u_saturation");
  const contrastLocation = gl.getUniformLocation(program, "u_contrast");
  const brightnessLocation = gl.getUniformLocation(program, "u_brightness");
  if (positionLocation < 0 || texCoordLocation < 0) return null;
  let textureReady = false;
  let textureWidth = 0;
  let textureHeight = 0;

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, texCoordBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(texCoordLocation);
  gl.vertexAttribPointer(texCoordLocation, 2, gl.FLOAT, false, 0, 0);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.uniform1i(imageLocation, 0);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.clearColor(0, 0, 0, 1);

  return {
    gl,
    texture,
    sourceSizeLocation,
    sharpnessLocation,
    saturationLocation,
    contrastLocation,
    brightnessLocation,
    draw(video, width, height) {
      if (!video.videoWidth || !video.videoHeight) return;
      const sourceWidth = Math.max(1, video.videoWidth);
      const sourceHeight = Math.max(1, video.videoHeight);
      const upscaleRatio = Math.max(width / sourceWidth, height / sourceHeight);
      const isLowSource = sourceWidth < 1920 || sourceHeight < 800;
      const sharpness = isLowSource
        ? Math.min(0.9, 0.56 + Math.max(0, upscaleRatio - 1) * 0.1)
        : Math.min(0.62, 0.44 + Math.max(0, upscaleRatio - 1) * 0.12);
      gl.viewport(0, 0, width, height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (!textureReady || textureWidth !== sourceWidth || textureHeight !== sourceHeight) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        textureReady = true;
        textureWidth = sourceWidth;
        textureHeight = sourceHeight;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
      }
      gl.uniform2f(
        sourceSizeLocation,
        1 / sourceWidth,
        1 / sourceHeight,
      );
      gl.uniform1f(sharpnessLocation, sharpness);
      gl.uniform1f(saturationLocation, isLowSource ? 1.12 : 1.075);
      gl.uniform1f(contrastLocation, isLowSource ? 1.085 : 1.058);
      gl.uniform1f(brightnessLocation, isLowSource ? 0.01 : 0.006);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
    dispose() {
      gl.deleteTexture(texture);
      gl.deleteBuffer(positionBuffer);
      gl.deleteBuffer(texCoordBuffer);
      gl.deleteProgram(program);
    },
  };
}

function create2DRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", {
    alpha: false,
    desynchronized: true,
  }) as Canvas2DContext | null;
  if (!context) return null;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return {
    draw(video: HTMLVideoElement, width: number, height: number) {
      context.clearRect(0, 0, width, height);
      context.drawImage(video, 0, 0, width, height);
    },
  };
}

export function UltraCanvasPlayer({
  src,
  format,
  targetWidth = 3840,
  targetHeight = 2160,
  onTimeUpdate,
  onEnded,
}: UltraCanvasPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const frameCallbackRef = useRef<number | null>(null);
  const decodedSizeRef = useRef("解析中");
  const initialOutputSize = calculateAdaptiveOutputSize(0, 0, targetWidth, targetHeight);
  const outputSizeRef = useRef<OutputSize>(initialOutputSize);
  const [status, setStatus] = useState<PlayerStatus>("loading");
  const [decodedSize, setDecodedSize] = useState("解析中");
  const [outputSize, setOutputSize] = useState<OutputSize>(initialOutputSize);
  const [rendererLabel, setRendererLabel] = useState<RendererLabel>("Canvas 2D");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void requestPlayback(video, true).then((played) => {
        setIsMuted(video.muted);
        if (!played) setStatus("error");
      });
    } else {
      video.pause();
    }
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  }, []);

  const seekTo = useCallback((value: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = value;
    setPosition(value);
  }, []);

  const changeVolume = useCallback((value: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = value;
    video.muted = value <= 0;
    setVolume(value);
    setIsMuted(video.muted);
  }, []);

  const enterFullscreen = useCallback(() => {
    const shell = shellRef.current;
    if (!shell) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void shell.requestFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current as VideoWithFrameCallback | null;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    let hls: HlsWithQualityGuard | null = null;
    let mounted = true;
    const playStage = shellRef.current?.parentElement as HTMLElement | null;
    const webglRenderer = createWebGLRenderer(canvas);
    const canvasRenderer = webglRenderer ? null : create2DRenderer(canvas);
    setRendererLabel(webglRenderer ? "WebGL 超分" : "Canvas 2D");
    setStatus("loading");
    decodedSizeRef.current = "解析中";
    setDecodedSize("解析中");

    const syncOutputSize = (sourceWidth = video.videoWidth, sourceHeight = video.videoHeight) => {
      const nextSize = calculateAdaptiveOutputSize(
        sourceWidth,
        sourceHeight,
        targetWidth,
        targetHeight,
      );
      const previousSize = outputSizeRef.current;

      if (canvas.width !== nextSize.width) canvas.width = nextSize.width;
      if (canvas.height !== nextSize.height) canvas.height = nextSize.height;
      playStage?.style.setProperty(
        "--play-aspect-ratio",
        `${nextSize.width} / ${nextSize.height}`,
      );

      if (
        previousSize.width !== nextSize.width ||
        previousSize.height !== nextSize.height
      ) {
        outputSizeRef.current = nextSize;
        setOutputSize(nextSize);
      }

      return nextSize;
    };

    syncOutputSize();

    const draw = () => {
      if (!mounted || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const { width, height } = outputSizeRef.current;
      try {
        if (webglRenderer) {
          webglRenderer.draw(video, width, height);
        } else {
          canvasRenderer?.draw(video, width, height);
        }
      } catch {
        canvasRenderer?.draw(video, width, height);
      }
    };

    const scheduleFrame = () => {
      if (!mounted) return;
      if (video.requestVideoFrameCallback) {
        frameCallbackRef.current = video.requestVideoFrameCallback(handleVideoFrame);
        return;
      }
      if (video.paused || video.ended) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        draw();
        scheduleFrame();
      });
    };

    const setDecodedSizeOnce = (nextSize: string) => {
      if (decodedSizeRef.current === nextSize) return;
      decodedSizeRef.current = nextSize;
      setDecodedSize(nextSize);
    };

    const updateDecodedSize = (width = video.videoWidth, height = video.videoHeight) => {
      syncOutputSize(width, height);
      setDecodedSizeOnce(`${width || 0}x${height || 0}`);
    };
    const handleLoadedMetadata = () => {
      updateDecodedSize();
    };

    const handleVideoFrame: VideoFrameCallback = (_now, metadata) => {
      if (!mounted) return;
      if (metadata.width && metadata.height) {
        updateDecodedSize(metadata.width, metadata.height);
      }
      draw();
      scheduleFrame();
    };

    const handleCanPlay = () => {
      setStatus("ready");
      updateDecodedSize();
      draw();
      void requestPlayback(video, false).then(() => {
        setIsMuted(video.muted);
      });
    };
    const handleError = () => setStatus("error");
    const handleTime = () => {
      const nextPosition = Math.floor(video.currentTime);
      const nextDuration = Math.floor(video.duration || 0);
      setPosition(video.currentTime || 0);
      setDuration(video.duration || 0);
      onTimeUpdate?.(nextPosition, nextDuration);
    };
    const handleEnded = () => onEnded?.();
    const handlePlay = () => {
      setIsPlaying(true);
      if (!video.requestVideoFrameCallback && rafRef.current === null) {
        scheduleFrame();
      }
    };
    const handlePause = () => {
      setIsPlaying(false);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    const handleVolume = () => {
      setVolume(video.volume);
      setIsMuted(video.muted);
    };
    const handleResize = () => {
      updateDecodedSize();
      draw();
    };

    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("canplay", handleCanPlay);
    video.addEventListener("resize", handleResize);
    video.addEventListener("error", handleError);
    video.addEventListener("timeupdate", handleTime);
    video.addEventListener("ended", handleEnded);
    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePause);
    video.addEventListener("volumechange", handleVolume);

    const isHls =
      format === "hls" || src.split("?")[0].toLowerCase().endsWith(".m3u8");
    if (isHls && !video.canPlayType("application/vnd.apple.mpegurl")) {
      import("hls.js")
        .then(({ default: Hls }) => {
          if (!mounted) return;
          if (!Hls.isSupported()) {
            setStatus("error");
            return;
          }
          hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            capLevelOnFPSDrop: false,
            capLevelToPlayerSize: false,
            ignoreDevicePixelRatio: true,
            testBandwidth: false,
            startFragPrefetch: true,
            maxBufferLength: 60,
            maxMaxBufferLength: 240,
            maxBufferSize: 180_000_000,
            maxStarvationDelay: 10,
            maxLoadingDelay: 10,
            abrBandWidthFactor: 1,
            abrBandWidthUpFactor: 1,
            abrMaxWithRealBitrate: true,
            abrEwmaDefaultEstimate: 80_000_000,
            abrEwmaDefaultEstimateMax: 160_000_000,
          });
          hls.loadSource(src);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (!hls) return;
            lockHighestLevel(hls);
            startHighestLevelGuard(hls);
          });
          hls.on(Hls.Events.LEVELS_UPDATED, () => {
            if (hls) lockHighestLevel(hls);
          });
          hls.on(Hls.Events.LEVEL_SWITCHED, () => {
            if (hls) lockHighestLevel(hls);
          });
          hls.on(Hls.Events.LEVEL_SWITCHING, (_event, data) => {
            if (!hls || !hls.levels.length || typeof data.level !== "number") return;
            const best = bestLevelIndex(hls.levels);
            if (data.level !== best) lockHighestLevel(hls);
          });
          hls.on(Hls.Events.FPS_DROP_LEVEL_CAPPING, () => {
            if (hls) lockHighestLevel(hls);
          });
          hls.on(Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED, () => {
            window.setTimeout(() => {
              if (hls) lockHighestLevel(hls);
            }, 800);
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!hls) return;
            if (!data.fatal) {
              lockHighestLevel(hls);
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else {
              setStatus("error");
            }
          });
          hls.on(Hls.Events.DESTROYING, () => {
            stopHighestLevelGuard(hls);
          });
        })
        .catch(() => {
          if (mounted) setStatus("error");
        });
    } else {
      video.src = src;
    }

    scheduleFrame();

    return () => {
      mounted = false;
      if (frameCallbackRef.current !== null && video.cancelVideoFrameCallback) {
        video.cancelVideoFrameCallback(frameCallbackRef.current);
        frameCallbackRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      video.removeEventListener("canplay", handleCanPlay);
      video.removeEventListener("resize", handleResize);
      video.removeEventListener("error", handleError);
      video.removeEventListener("timeupdate", handleTime);
      video.removeEventListener("ended", handleEnded);
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("pause", handlePause);
      video.removeEventListener("volumechange", handleVolume);
      webglRenderer?.dispose();
      if (hls) {
        stopHighestLevelGuard(hls);
        hls.destroy();
      } else {
        video.removeAttribute("src");
        video.load();
      }
      playStage?.style.removeProperty("--play-aspect-ratio");
    };
  }, [format, onEnded, onTimeUpdate, src, targetHeight, targetWidth]);

  return (
    <div ref={shellRef} className="ultra-player">
      <video
        ref={videoRef}
        className="ultra-player-video"
        playsInline
        preload="auto"
        muted={false}
      />
      <canvas
        ref={canvasRef}
        className="ultra-player-canvas"
        width={outputSize.width}
        height={outputSize.height}
        onClick={togglePlay}
      />
      <div className="ultra-player-badge">
        <strong>4K 自适应</strong>
        <span>
          {rendererLabel} · 输出 {outputSize.width}x{outputSize.height} · 源 {decodedSize}
        </span>
      </div>
      <div className="ultra-player-controls">
        <button type="button" className="ultra-icon-btn" onClick={togglePlay} title={isPlaying ? "暂停" : "播放"}>
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <input
          className="ultra-seek"
          type="range"
          min={0}
          max={Number.isFinite(duration) && duration > 0 ? duration : 0}
          step={0.1}
          value={Math.min(position, duration || 0)}
          onChange={(event) => seekTo(Number(event.currentTarget.value))}
          aria-label="播放进度"
        />
        <button type="button" className="ultra-icon-btn" onClick={toggleMute} title={isMuted ? "取消静音" : "静音"}>
          {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        <input
          className="ultra-volume"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={isMuted ? 0 : volume}
          onChange={(event) => changeVolume(Number(event.currentTarget.value))}
          aria-label="音量"
        />
        <button type="button" className="ultra-icon-btn" onClick={enterFullscreen} title="全屏">
          <Maximize size={18} />
        </button>
      </div>
      {status !== "ready" ? (
        <div className={`ultra-player-state ${status === "error" ? "error-line" : ""}`}>
          {status === "error" ? "播放失败，换条线路试试" : "4K WebGL 渲染准备中…"}
        </div>
      ) : null}
    </div>
  );
}
