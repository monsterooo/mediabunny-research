import {
	ALL_FORMATS,
	AudioBufferSink,
	BlobSource,
	CanvasSink,
	Input,
	UrlSource,
	WrappedAudioBuffer,
	WrappedCanvas,
} from "mediabunny";

import SampleFileUrl from "../../docs/assets/big-buck-bunny-trimmed.mp4";
(document.querySelector("#sample-file-download") as HTMLAnchorElement).href =
	SampleFileUrl;

const selectMediaButton = document.querySelector(
	"#select-file"
) as HTMLButtonElement;
const loadUrlButton = document.querySelector("#load-url") as HTMLButtonElement;
const fileNameElement = document.querySelector(
	"#file-name"
) as HTMLParagraphElement;
const horizontalRule = document.querySelector("hr") as HTMLHRElement;
const loadingElement = document.querySelector(
	"#loading-element"
) as HTMLParagraphElement;
const playerContainer = document.querySelector("#player") as HTMLDivElement;
const canvas = document.querySelector("canvas") as HTMLCanvasElement;
const controlsElement = document.querySelector("#controls") as HTMLDivElement;
const playButton = document.querySelector("#play-button") as HTMLButtonElement;
const playIcon = document.querySelector("#play-icon") as HTMLSpanElement;
const pauseIcon = document.querySelector("#pause-icon") as HTMLSpanElement;
const currentTimeElement = document.querySelector(
	"#current-time"
) as HTMLSpanElement;
const durationElement = document.querySelector("#duration") as HTMLSpanElement;
const progressBarContainer = document.querySelector(
	"#progress-bar-container"
) as HTMLDivElement;
const progressBar = document.querySelector("#progress-bar") as HTMLDivElement;
const volumeBarContainer = document.querySelector(
	"#volume-bar-container"
) as HTMLDivElement;
const volumeBar = document.querySelector("#volume-bar") as HTMLDivElement;
const volumeIconWrapper = document.querySelector(
	"#volume-icon-wrapper"
) as HTMLDivElement;
const volumeButton = document.querySelector(
	"#volume-button"
) as HTMLButtonElement;
const fullscreenButton = document.querySelector(
	"#fullscreen-button"
) as HTMLButtonElement;
const errorElement = document.querySelector("#error-element") as HTMLDivElement;
const warningElement = document.querySelector(
	"#warning-element"
) as HTMLDivElement;

const context = canvas.getContext("2d")!;

let audioContext: AudioContext | null = null;
// 音频控制，会连接到视频的音频轨道
let gainNode: GainNode | null = null;

let fileLoaded = false;
// 视频数据流接收器，可获取视频画面或者宽高旋转等属性
let videoSink: CanvasSink | null = null;
// 音频接收器，主要是利用它的buffer获取数据
let audioSink: AudioBufferSink | null = null;

let totalDuration = 0;
/** The value of the audio context's currentTime the moment the playback was started. */
// 创建以来，经过的时间戳，反映了音频上下文的内部时钟进度
let audioContextStartTime: number | null = null;
let playing = false;
/** The timestamp within the media file when the playback was started. */
// 用于记录开放播放的时间差，尤其是在用户拖动播放进度条时。需要更新该值以便下次播放时间可以计算正确。单位秒
// 也可以理解为在媒体文件中的位置，比如播放到第12秒
let playbackTimeAtStart = 0;

let videoFrameIterator: AsyncGenerator<WrappedCanvas, void, unknown> | null =
	null;
let audioBufferIterator: AsyncGenerator<
	WrappedAudioBuffer,
	void,
	unknown
> | null = null;
let nextFrame: WrappedCanvas | null = null;
const queuedAudioNodes: Set<AudioBufferSourceNode> = new Set();

/**
 * Used to prevent async race conditions. When seekId is incremented, already-running async functions will be prevented
 * from having an effect.
 */
let asyncId = 0;

let draggingProgressBar = false;
let volume = 0.7;
let draggingVolumeBar = false;
let volumeMuted = false;

/** === INIT LOGIC === */

/*
initMediaPlayer 函数是媒体播放器的初始化入口点，负责加载并准备视频或音频文件（可以是本地 File 对象或远程 URL 字符串），设置必要的音频和视频处理组件，并处理潜在的错误和警告。下面我一步步解释这个函数做了什么：

### 1. __停止现有播放并重置状态__

- 如果当前正在播放（playing 为 true），调用 pause() 函数暂停播放。
- 终止现有的视频帧迭代器（videoFrameIterator）和音频缓冲迭代器（audioBufferIterator）。
- 递增 asyncId 以防止异步竞争条件（确保旧的异步操作不会影响新加载）。
- 重置 fileLoaded 为 false，并更新 UI：显示文件名、加载指示器，隐藏播放器容器，并清空错误和警告消息。

### 2. __创建输入源并计算媒体时长__

- 根据 resource 类型创建源对象：如果是 File，则用 BlobSource；如果是字符串（URL），则用 UrlSource。
- 创建 Input 对象，指定支持的所有格式（ALL_FORMATS）。
- 重置 playbackTimeAtStart 为 0。
- 异步计算媒体总时长（totalDuration），并格式化为字符串显示在 durationElement 上。

### 3. __获取并验证视频和音频轨道__

- 获取主要视频轨道（videoTrack）和音频轨道（audioTrack）。
- 检查视频轨道：如果编解码器不支持或无法解码，设置 videoTrack 为 null，并添加问题消息。
- 类似地检查音频轨道。
- 如果两者都不可用，抛出错误（例如“No audio or video track found.”）。
- 如果有问题但至少有一个轨道可用，显示警告消息在 warningElement。

### 4. __设置音频上下文__

- 创建 AudioContext，使用音频轨道的采样率（sampleRate）以确保正确播放（尤其是低采样率文件）。
- 创建 GainNode 用于音量控制，并连接到 AudioContext 的 destination。
- 调用 updateVolume() 更新初始音量。

### 5. __设置视频和音频 Sink__

- 检查视频是否支持透明度（canBeTransparent），据此设置播放器容器的背景。
- 如果有视频轨道，创建 CanvasSink（用于处理视频帧、旋转等），池大小为 2（仅保留当前和下一帧）。
- 如果有音频轨道，创建 AudioBufferSink（用于获取 Web Audio API 兼容的 AudioBuffer）。
- 根据轨道存在调整 UI：显示/隐藏画布（canvas）和音量控件。

### 6. __启动视频迭代器并可能自动播放__

- 调用 startVideoIterator() 创建视频帧迭代器并渲染第一帧。
- 如果 AudioContext 处于“running”状态，自动调用 play() 开始播放。
- 隐藏加载指示器，显示播放器容器。
- 如果只有音频轨道，始终显示控件（controlsElement）。

### 7. __错误处理__

- 如果任何步骤出错（如轨道不支持），捕获错误，记录到控制台，并在 errorElement 显示错误消息。
- 隐藏加载和播放器 UI。

*/
const initMediaPlayer = async (resource: File | string) => {
	try {
		// First, dispose any ongoing playback:

		if (playing) {
			pause();
		}

		void videoFrameIterator?.return();
		void audioBufferIterator?.return();
		asyncId++;

		fileLoaded = false;
		fileNameElement.textContent =
			resource instanceof File ? resource.name : resource;
		horizontalRule.style.display = "";
		loadingElement.style.display = "";
		playerContainer.style.display = "none";
		errorElement.textContent = "";
		warningElement.textContent = "";

		// Create an Input from the resource
		const source =
			resource instanceof File
				? new BlobSource(resource)
				: new UrlSource(resource);
		const input = new Input({
			source,
			formats: ALL_FORMATS,
		});

		// 初始化开始播放时间为 0
		playbackTimeAtStart = 0;
		// 获取总的时长
		totalDuration = await input.computeDuration();
		// 格式化成显示时间
		durationElement.textContent = formatSeconds(totalDuration);
		// 获取视频轨道
		let videoTrack = await input.getPrimaryVideoTrack();
		// 获取音频轨道
		let audioTrack = await input.getPrimaryAudioTrack();

		let problemMessage = "";

		if (videoTrack) {
			if (videoTrack.codec === null) {
				problemMessage += "Unsupported video codec. ";
				videoTrack = null;
			} else if (!(await videoTrack.canDecode())) {
				problemMessage += "Unable to decode the video track. ";
				videoTrack = null;
			}
		}

		if (audioTrack) {
			if (audioTrack.codec === null) {
				problemMessage += "Unsupported audio codec. ";
				audioTrack = null;
			} else if (!(await audioTrack.canDecode())) {
				problemMessage += "Unable to decode the audio track. ";
				audioTrack = null;
			}
		}

		if (!videoTrack && !audioTrack) {
			if (!problemMessage) {
				problemMessage = "No audio or video track found.";
			}

			throw new Error(problemMessage);
		}

		if (problemMessage) {
			warningElement.textContent = problemMessage;
		}

		const AudioContext =
			window.AudioContext || (window as any).webkitAudioContext;

		// We must create the audio context with the matching sample rate for correct acoustic results
		// (especially for low-sample rate files)
		audioContext = new AudioContext({ sampleRate: audioTrack?.sampleRate });
		gainNode = audioContext.createGain();
		gainNode.connect(audioContext.destination);
		// 调整音量
		updateVolume();

		const videoCanBeTransparent = videoTrack
			? await videoTrack.canBeTransparent()
			: false;

		playerContainer.style.background = videoCanBeTransparent
			? "transparent"
			: "";

		// For video, let's use a CanvasSink as it handles rotation and closing video samples for us.
		// Pool size of 2: We'll only ever have the current and the next frame around, so we only need two canvases.
		// 创建视频数据流接收器
		videoSink =
			videoTrack &&
			new CanvasSink(videoTrack, {
				poolSize: 2,
				fit: "contain", // In case the video changes dimensions over time
				alpha: videoCanBeTransparent,
			});
		// For audio, we'll use an AudioBufferSink to directly retrieve AudioBuffers compatible with the Web Audio API
		// 创建音频数据流接收器
		audioSink = audioTrack && new AudioBufferSink(audioTrack);

		// Show the canvas if there's a video track, otherwise hide it
		if (videoTrack) {
			canvas.style.display = "";
			canvas.width = videoTrack.displayWidth;
			canvas.height = videoTrack.displayHeight;
		} else {
			canvas.style.display = "none";
		}

		// Show volume controls if there's an audio track, otherwise hide them
		if (audioTrack) {
			volumeButton.style.display = "";
			volumeBarContainer.style.display = "";
		} else {
			volumeButton.style.display = "none";
			volumeBarContainer.style.display = "none";
		}

		fileLoaded = true;

		// 渲染视频
		await startVideoIterator();

		// running 的意思是活跃状态，意思就是音频已经准备好了。
		// 这里的取名很值得思考，是不是应该叫 ready 更好呢
		if (audioContext.state === "running") {
			// Start playback automatically if the audio context permits
			// 如果一切就绪就开始自动播放
			await play();
		}

		loadingElement.style.display = "none";
		playerContainer.style.display = "";

		if (!videoSink) {
			// If there's only an audio track, always show the controls
			controlsElement.style.opacity = "1";
			controlsElement.style.pointerEvents = "";
			playerContainer.style.cursor = "";
		}
	} catch (error) {
		console.error(error);

		errorElement.textContent = String(error);
		loadingElement.style.display = "none";
		playerContainer.style.display = "none";
	}
};

/** === VIDEO RENDERING LOGIC === */

/** Creates a new video frame iterator and renders the first video frame. */
// 此函数的作用是将视频当前帧绘制到 canvas 上
const startVideoIterator = async () => {
	if (!videoSink) {
		return;
	}

	asyncId++;

	// 停止之前的迭代工作(mediabunny内部自定义实现)
	await videoFrameIterator?.return(); // Dispose of the current iterator

	// Create a new iterator
	// 这里创建了一个WrappedCanvas的迭代器
	videoFrameIterator = videoSink.canvases(getPlaybackTime());

	// Get the first two frames
	// 这里的 next 是调用 BaseMediaSampleSink.mediaSamplesInRange.next
	const firstFrame = (await videoFrameIterator.next()).value ?? null;
	const secondFrame = (await videoFrameIterator.next()).value ?? null;

	// 记录下一帧
	nextFrame = secondFrame;

	if (firstFrame) {
		// Draw the first frame
		// 将当前帧绘制到 canvas 上
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(firstFrame.canvas, 0, 0);
	}
};

/** Runs every frame; updates the canvas if necessary. */
const render = (requestFrame = true) => {
	if (fileLoaded) {
		const playbackTime = getPlaybackTime();
		if (playbackTime >= totalDuration) {
			// Pause playback once the end is reached
			pause();
			playbackTimeAtStart = totalDuration;
		}

		// Check if the current playback time has caught up to the next frame
		if (nextFrame && nextFrame.timestamp <= playbackTime) {
			context.clearRect(0, 0, canvas.width, canvas.height);
			context.drawImage(nextFrame.canvas, 0, 0);
			nextFrame = null;

			// Request the next frame
			void updateNextFrame();
		}

		if (!draggingProgressBar) {
			updateProgressBarTime(playbackTime);
		}
	}

	if (requestFrame) {
		requestAnimationFrame(() => render());
	}
};
render();

// Also call the render function on an interval to make sure the video keeps updating even if the tab isn't visible
setInterval(() => render(false), 500);

/** Iterates over the video frame iterator until it finds a video frame in the future. */
const updateNextFrame = async () => {
	const currentAsyncId = asyncId;

	// We have a loop here because we may need to iterate over multiple frames until we reach a frame in the future
	while (true) {
		const newNextFrame = (await videoFrameIterator!.next()).value ?? null;
		if (!newNextFrame) {
			break;
		}

		if (currentAsyncId !== asyncId) {
			break;
		}

		const playbackTime = getPlaybackTime();
		if (newNextFrame.timestamp <= playbackTime) {
			// Draw it immediately
			context.clearRect(0, 0, canvas.width, canvas.height);
			context.drawImage(newNextFrame.canvas, 0, 0);
		} else {
			// Save it for later
			nextFrame = newNextFrame;
			break;
		}
	}
};

/** === AUDIO PLAYBACK LOGIC === */

/** Loops over the audio buffer iterator, scheduling the audio to be played in the audio context. */
const runAudioIterator = async () => {
	if (!audioSink) {
		return;
	}

	// To play back audio, we loop over all audio chunks (typically very short) of the file and play them at the correct
	// timestamp. The result is a continuous, uninterrupted audio signal.
	// 这里播放音频的逻辑就是不间断的播放音频块，注意这里是迭代器一个音频块播放完毕紧接着就会播放下一个音频块
	for await (const { buffer, timestamp } of audioBufferIterator!) {
		const node = audioContext!.createBufferSource();
		node.buffer = buffer;
		node.connect(gainNode!);

		/*
- 用户拖动进度条到 30 秒位置，然后点击播放
- 音频迭代器返回一个音频块，该块在媒体文件中的位置是 35 秒 (`timestamp = 35`)

```javascript
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
                    媒体文件时间轴 (音频实际内容)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

0秒              30秒           35秒              40秒         总时长
├────────────────┼──────────────┼─────────────────┼───────────────┤
                 ↑              ↑
                 │              │
           开始播放位置      当前音频块位置
        (playbackTimeAtStart)  (timestamp)
              = 30秒             = 35秒

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
                   AudioContext 时间轴 (系统时钟)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

95秒             100秒          105秒             110秒
├────────────────┼──────────────┼─────────────────┼───────────────┤
                 ↑              ↑
                 │              │
           点击播放的时刻    音频块应该播放的时刻
      (audioContextStartTime) (startTimestamp)
             = 100秒            = 105秒
```
*/
		const startTimestamp =
			audioContextStartTime! + timestamp - playbackTimeAtStart;

		// Two cases: Either, the audio starts in the future or in the past
		// 有两种情况音频在未来的时刻开始，或者在过去的时刻开始
		if (startTimestamp >= audioContext!.currentTime) {
			// If the audio starts in the future, easy, we just schedule it
			// 如果在未来时刻开始，直接播放
			node.start(startTimestamp);
		} else {
			// If it starts in the past, then let's only play the audible section that remains from here on out
			// 如果当前播放在104秒(currentTime)，但是startTimestamp是102秒，那么 104 - 102 = 2，错过了 2 秒，这里的 offset 就是需要偏移 2 秒
			node.start(
				audioContext!.currentTime,
				audioContext!.currentTime - startTimestamp
			);
		}

		queuedAudioNodes.add(node);
		node.onended = () => {
			queuedAudioNodes.delete(node);
		};

		// If we're more than a second ahead of the current playback time, let's slow down the loop until time has
		// passed.
		if (timestamp - getPlaybackTime() >= 1) {
			await new Promise<void>((resolve) => {
				const id = setInterval(() => {
					if (timestamp - getPlaybackTime() < 1) {
						clearInterval(id);
						resolve();
					}
				}, 100);
			});
		}
	}
};

/** === PLAYBACK CONTROL LOGIC === */

/** Returns the current playback time in the media file. */
// 返回媒体文件(音频)的播放时间(秒)
const getPlaybackTime = () => {
	if (playing) {
		// To ensure perfect audio-video sync, we always use the audio context's clock to determine playback time, even
		// when there is no audio track.
		// 使用音频的内部时钟来确定当前播放时间，即使没有音频轨道
		// currentTime 为 audioContext 的内部时钟，意思是创建这个对象到现在所经过的时间
		// audioContextStartTime 为上一次播放时记录的 currentTime 时间
		return (
			audioContext!.currentTime - audioContextStartTime! + playbackTimeAtStart
		);
	} else {
		return playbackTimeAtStart;
	}
};

// 开始播放
const play = async () => {
	// 这里的状态是：
	// suspended -> running 从暂停到活跃调用resume()
	// running -> suspended 从活跃到暂停调用suspend()
	// 从任何状态到 "closed"：调用 close()，此时上下文无法再恢复到 "running"

	// 如果音频上下文暂停了，则恢复
	if (audioContext!.state === "suspended") {
		await audioContext!.resume();
	}

	// 如果播放完毕，则回到开头从新渲染第一帧
	if (getPlaybackTime() === totalDuration) {
		// If we're at the end, let's snap back to the start
		playbackTimeAtStart = 0;
		await startVideoIterator();
	}

	/*
		记录当前开始时，音频的内部时钟(创建这个音频开始到现在的时间)
	*/
	audioContextStartTime = audioContext!.currentTime;
	playing = true;

	// 如果视频中存在音频轨道，则开始播放音频
	if (audioSink) {
		// Start the audio iterator
		// 暂停之前的音频数据流迭代器
		void audioBufferIterator?.return();
		// 创建一个获取音频数据流的迭代器
		audioBufferIterator = audioSink?.buffers(getPlaybackTime());
		// 运行音频迭代器
		void runAudioIterator();
	}

	playIcon.style.display = "none";
	pauseIcon.style.display = "";
};

const pause = () => {
	playbackTimeAtStart = getPlaybackTime();
	playing = false;
	void audioBufferIterator?.return(); // This stops any for-loops that are iterating the iterator
	audioBufferIterator = null;

	// Stop all audio nodes that were already queued to play
	for (const node of queuedAudioNodes) {
		node.stop();
	}
	queuedAudioNodes.clear();

	playIcon.style.display = "";
	pauseIcon.style.display = "none";
};

const togglePlay = () => {
	if (playing) {
		pause();
	} else {
		void play();
	}
};

const seekToTime = async (seconds: number) => {
	updateProgressBarTime(seconds);

	const wasPlaying = playing;

	if (wasPlaying) {
		pause();
	}

	console.log("seeking to", seconds);
	playbackTimeAtStart = seconds;

	await startVideoIterator();

	if (wasPlaying && playbackTimeAtStart < totalDuration) {
		void play();
	}
};

/** === PROGRESS BAR LOGIC === */

const updateProgressBarTime = (seconds: number) => {
	currentTimeElement.textContent = formatSeconds(seconds);
	progressBar.style.width = `${(seconds / totalDuration) * 100}%`;
};

progressBarContainer.addEventListener("pointerdown", (event) => {
	draggingProgressBar = true;
	progressBarContainer.setPointerCapture(event.pointerId);

	const rect = progressBarContainer.getBoundingClientRect();
	const completion = Math.max(
		Math.min((event.clientX - rect.left) / rect.width, 1),
		0
	);
	updateProgressBarTime(completion * totalDuration);

	clearTimeout(hideControlsTimeout);

	window.addEventListener(
		"pointerup",
		(event) => {
			draggingProgressBar = false;
			progressBarContainer.releasePointerCapture(event.pointerId);

			const rect = progressBarContainer.getBoundingClientRect();
			const completion = Math.max(
				Math.min((event.clientX - rect.left) / rect.width, 1),
				0
			);
			const newTime = completion * totalDuration;

			void seekToTime(newTime);
			showControlsTemporarily();
		},
		{ once: true }
	);
});

progressBarContainer.addEventListener("pointermove", (event) => {
	if (draggingProgressBar) {
		const rect = progressBarContainer.getBoundingClientRect();
		const completion = Math.max(
			Math.min((event.clientX - rect.left) / rect.width, 1),
			0
		);
		updateProgressBarTime(completion * totalDuration);
	}
});

/** === VOLUME CONTROL LOGIC === */

const updateVolume = () => {
	const actualVolume = volumeMuted ? 0 : volume;

	volumeBar.style.width = `${actualVolume * 100}%`;
	gainNode!.gain.value = actualVolume ** 2; // Quadratic for more fine-grained control

	const iconNumber = volumeMuted ? 0 : Math.ceil(1 + 3 * volume);
	for (let i = 0; i < volumeIconWrapper.children.length; i++) {
		const icon = volumeIconWrapper.children[i] as HTMLImageElement;
		icon.style.display = i === iconNumber ? "" : "none";
	}
};

volumeBarContainer.addEventListener("pointerdown", (event) => {
	draggingVolumeBar = true;
	volumeBarContainer.setPointerCapture(event.pointerId);

	const rect = volumeBarContainer.getBoundingClientRect();
	volume = Math.max(Math.min((event.clientX - rect.left) / rect.width, 1), 0);
	volumeMuted = false;
	updateVolume();

	clearTimeout(hideControlsTimeout);

	window.addEventListener(
		"pointerup",
		(event) => {
			draggingVolumeBar = false;
			volumeBarContainer.releasePointerCapture(event.pointerId);

			const rect = volumeBarContainer.getBoundingClientRect();
			volume = Math.max(
				Math.min((event.clientX - rect.left) / rect.width, 1),
				0
			);
			updateVolume();

			showControlsTemporarily();
		},
		{ once: true }
	);
});

volumeButton.addEventListener("click", () => {
	volumeMuted = !volumeMuted;
	updateVolume();
});

volumeBarContainer.addEventListener("pointermove", (event) => {
	if (draggingVolumeBar) {
		const rect = volumeBarContainer.getBoundingClientRect();
		volume = Math.max(Math.min((event.clientX - rect.left) / rect.width, 1), 0);
		updateVolume();
	}
});

/** === CONTROL UI LOGIC === */

const showControlsTemporarily = () => {
	if (!videoSink) {
		// Shouldn't run if there's only an audio track
		return;
	}

	controlsElement.style.opacity = "1";
	controlsElement.style.pointerEvents = "";
	playerContainer.style.cursor = "";

	clearTimeout(hideControlsTimeout);
	hideControlsTimeout = window.setTimeout(() => {
		if (draggingProgressBar) {
			return;
		}

		hideControls();
		playerContainer.style.cursor = "none";
	}, 2000);
};

const hideControls = () => {
	controlsElement.style.opacity = "0";
	controlsElement.style.pointerEvents = "none";
};
hideControls();

let hideControlsTimeout = -1;
playerContainer.addEventListener("pointermove", (event) => {
	if (event.pointerType !== "touch") {
		showControlsTemporarily();
	}
});
playerContainer.addEventListener("pointerleave", (event) => {
	if (!videoSink) {
		// Shouldn't run if there's only an audio track
		return;
	}

	if (
		draggingProgressBar ||
		draggingVolumeBar ||
		event.pointerType === "touch"
	) {
		return;
	}

	hideControls();
	clearTimeout(hideControlsTimeout);
});

/** === EVENT LISTENERS === */

playButton.addEventListener("click", togglePlay);
window.addEventListener("keydown", (e) => {
	if (!fileLoaded) {
		return;
	}

	if (e.code === "Space" || e.code === "KeyK") {
		togglePlay();
	} else if (e.code === "KeyF") {
		fullscreenButton.click();
	} else if (e.code === "ArrowLeft") {
		const newTime = Math.max(getPlaybackTime() - 5, 0);
		void seekToTime(newTime);
	} else if (e.code === "ArrowRight") {
		const newTime = Math.min(getPlaybackTime() + 5, totalDuration);
		void seekToTime(newTime);
	} else if (e.code === "KeyM") {
		volumeButton.click();
	} else {
		return;
	}

	showControlsTemporarily();
	e.preventDefault();
});

fullscreenButton.addEventListener("click", () => {
	if (document.fullscreenElement) {
		void document.exitFullscreen();
	} else {
		playerContainer.requestFullscreen().catch((e) => {
			console.error("Failed to enter fullscreen mode:", e);
		});
	}
});

// I'm sorry for this
const isTouchDevice = () => {
	return "ontouchstart" in window;
};

playerContainer.addEventListener("click", () => {
	if (isTouchDevice()) {
		if (controlsElement.style.opacity === "1") {
			hideControls();
		} else {
			showControlsTemporarily();
		}
	} else {
		togglePlay();
	}
});
controlsElement.addEventListener("click", (event) => {
	// Make sure this does NOT toggle play
	event.stopPropagation();
	showControlsTemporarily();
});

/** === UTILS === */

const formatSeconds = (seconds: number) => {
	const showMilliseconds = window.innerWidth >= 640;

	seconds = Math.round(seconds * 1000) / 1000; // Round to milliseconds

	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const remainingSeconds = Math.floor(seconds % 60);
	const millisecs = Math.floor((1000 * seconds) % 1000)
		.toString()
		.padStart(3, "0");

	let result: string;
	if (hours > 0) {
		result =
			`${hours}:${minutes.toString().padStart(2, "0")}` +
			`:${remainingSeconds.toString().padStart(2, "0")}`;
	} else {
		result = `${minutes.toString().padStart(2, "0")}:${remainingSeconds
			.toString()
			.padStart(2, "0")}`;
	}

	if (showMilliseconds) {
		result += `.${millisecs}`;
	}

	return result;
};

window.addEventListener("resize", () => {
	if (totalDuration) {
		updateProgressBarTime(getPlaybackTime());
		durationElement.textContent = formatSeconds(totalDuration);
	}
});

/** === FILE SELECTION LOGIC === */

selectMediaButton.addEventListener("click", () => {
	const fileInput = document.createElement("input");
	fileInput.type = "file";
	fileInput.accept = "video/*,video/x-matroska,audio/*,audio/aac";
	fileInput.addEventListener("change", () => {
		const file = fileInput.files?.[0];
		if (!file) {
			return;
		}

		void initMediaPlayer(file);
	});

	fileInput.click();
});

loadUrlButton.addEventListener("click", () => {
	const url = prompt(
		"Please enter a URL of a media file. Note that it must be HTTPS and support cross-origin requests, so have the" +
			" right CORS headers set.",
		"https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4"
	);
	if (!url) {
		return;
	}

	void initMediaPlayer(url);
});

document.addEventListener("dragover", (event) => {
	event.preventDefault();
	event.dataTransfer!.dropEffect = "copy";
});

document.addEventListener("drop", (event) => {
	event.preventDefault();
	const files = event.dataTransfer?.files;
	const file = files && files.length > 0 ? files[0] : undefined;
	if (file) {
		void initMediaPlayer(file);
	}
});
