## `getPlaybackTime` 函数分析

### 函数定义
```typescript
/** Returns the current playback time in the media file. */
const getPlaybackTime = () => {
	if (playing) {
		// To ensure perfect audio-video sync, we always use the audio context's clock to determine playback time, even
		// when there is no audio track.
		return (
			audioContext!.currentTime - audioContextStartTime! + playbackTimeAtStart
		);
	} else {
		return playbackTimeAtStart;
	}
};
```

### 核心作用
**返回当前在媒体文件中的播放时间位置（单位：秒）**

### 涉及的关键变量

1. **`playing`**: 布尔值，表示媒体是否正在播放
2. **`audioContext.currentTime`**: Web Audio API 提供的高精度时钟，表示音频上下文创建以来经过的时间
3. **`audioContextStartTime`**: 记录开始播放时 `audioContext.currentTime` 的值
4. **`playbackTimeAtStart`**: 记录开始播放时在媒体文件中的时间位置（重要：支持拖动进度条后的播放）

### 工作原理

#### 播放中（playing = true）
使用公式计算当前播放位置：
```
当前播放时间 = (当前音频上下文时间 - 播放开始时的音频上下文时间) + 播放开始时的媒体位置
```

**示例：**
- 用户拖动进度条到 30 秒位置并开始播放
- 此时：`playbackTimeAtStart = 30`，`audioContextStartTime = 100`（假设值）
- 经过 5 秒后：`audioContext.currentTime = 105`
- 计算：`105 - 100 + 30 = 35` 秒 ✅

#### 暂停中（playing = false）
直接返回 `playbackTimeAtStart`，即暂停时的播放位置。

### 设计亮点

1. **精确的音视频同步**：始终使用 `audioContext.currentTime` 作为时间基准，这是 Web Audio API 提供的高精度时钟，即使没有音频轨道也使用它，确保音视频完美同步。

2. **支持任意位置开始播放**：通过 `playbackTimeAtStart` 变量，支持从媒体的任意位置开始播放（如用户拖动进度条后）。

3. **状态感知**：区分播放和暂停状态，暂停时不进行计算，直接返回暂停位置。

### 应用场景

该函数在多处被调用：
- **`render()`**: 每帧渲染时判断是否需要更新视频帧
- **`updateNextFrame()`**: 判断是否立即绘制新帧或等待
- **`runAudioIterator()`**: 计算音频节点的播放时间
- **`seekToTime()`**: 跳转到指定时间
- **进度条更新**: 实时显示当前播放进度
- **快捷键控制**: 左右箭头键快进/快退

这是整个媒体播放器的时间控制核心，保证了播放的流畅性和准确性。

## 关于 `getPlaybackTime` 的补充说明

### 为什么计算后是 35 秒？

让我用时间轴来解释：

**场景：用户拖动进度条到 30 秒并开始播放**

```
媒体文件时间轴:  [0秒 -------- 30秒 -------- 35秒 -------- 总时长]
                              ↑ 开始播放      ↑ 5秒后的位置
                              
真实世界时间:     [... 100秒 -------------- 105秒 ...]
                      ↑ 点击播放按钮        ↑ 5秒后
                      audioContextStartTime  audioContext.currentTime
```

**计算过程：**
1. 用户拖动到 30 秒位置：`playbackTimeAtStart = 30`
2. 点击播放时记录：`audioContextStartTime = 100`（音频上下文的当前时间）
3. 5 秒真实时间过去后：`audioContext.currentTime = 105`
4. 计算当前播放位置：`(105 - 100) + 30 = 35 秒` ✅

**解释：**
- `(105 - 100) = 5` 表示**已播放了 5 秒**
- `+ 30` 表示**从媒体文件的 30 秒位置开始**
- 结果 `35` 表示**现在播放到媒体文件的 35 秒位置**

### 这个计算后的时间用于什么？

`getPlaybackTime()` 返回的时间是整个播放器的**时间基准**，被广泛应用于：

#### 1. **视频帧渲染** (`render` 函数)
```typescript
const render = () => {
    const playbackTime = getPlaybackTime();  // 获取当前播放时间
    
    // 判断是否播放结束
    if (playbackTime >= totalDuration) {
        pause();
        playbackTimeAtStart = totalDuration;
    }
    
    // 判断是否需要显示下一帧
    if (nextFrame && nextFrame.timestamp <= playbackTime) {
        // 如果下一帧的时间戳 <= 当前播放时间，就绘制它
        context.drawImage(nextFrame.canvas, 0, 0);
        void updateNextFrame();
    }
};
```
**作用**：判断当前应该显示哪一帧视频

#### 2. **音频播放调度** (`runAudioIterator` 函数)
```typescript
const runAudioIterator = async () => {
    for await (const { buffer, timestamp } of audioBufferIterator!) {
        const startTimestamp = 
            audioContextStartTime! + timestamp - playbackTimeAtStart;
        
        // 根据当前播放时间安排音频块的播放时间
        node.start(startTimestamp);
        
        // 如果音频超前了，等待一下
        if (timestamp - getPlaybackTime() >= 1) {
            await new Promise(...);
        }
    }
};
```
**作用**：精确调度音频块的播放时间，确保音视频同步

#### 3. **进度条更新** (`updateProgressBarTime` 函数)
```typescript
const render = () => {
    if (!draggingProgressBar) {
        updateProgressBarTime(getPlaybackTime());  // 更新进度条显示
    }
};

const updateProgressBarTime = (seconds: number) => {
    currentTimeElement.textContent = formatSeconds(seconds);  // 显示 "0:35"
    progressBar.style.width = `${(seconds / totalDuration) * 100}%`;  // 35/300 = 11.67%
};
```
**作用**：实时更新进度条位置和当前时间显示

#### 4. **快进/快退控制**
```typescript
window.addEventListener('keydown', (e) => {
    if (e.code === 'ArrowLeft') {
        // 左箭头：后退 5 秒
        const newTime = Math.max(getPlaybackTime() - 5, 0);
        seekToTime(newTime);  // 从 35秒 跳到 30秒
    } else if (e.code === 'ArrowRight') {
        // 右箭头：快进 5 秒  
        const newTime = Math.min(getPlaybackTime() + 5, totalDuration);
        seekToTime(newTime);  // 从 35秒 跳到 40秒
    }
});
```
**作用**：计算快进/快退后的目标时间

#### 5. **视频迭代器创建** (`startVideoIterator` 函数)
```typescript
const startVideoIterator = async () => {
    // 从当前播放位置创建视频帧迭代器
    videoFrameIterator = videoSink.canvases(getPlaybackTime());
};
```
**作用**：告诉视频解码器从哪个时间点开始提供视频帧

### 总结

`getPlaybackTime()` 是整个播放器的**核心时钟**，它：
- **在播放时**：动态计算当前播放到媒体文件的哪个时间点
- **在暂停时**：保持暂停时的时间位置不变
- **应用场景**：视频渲染、音频同步、进度显示、跳转控制等所有需要知道"现在播放到哪里"的地方

它就像播放器的"心跳"，所有组件都依赖它来保持同步。