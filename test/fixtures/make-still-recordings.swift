// Makes the still recordings in this folder. To run it from the root of the repository:
//   swift test/fixtures/make-still-recordings.swift
//
// It writes them the way native/recorder does: a frame only when the screen changes, the last frame
// again when the recording stops, and the end of the session at that same time. ffmpeg can't write
// such files, and it handles them differently from its own.
//
// The screen is dark gray, gets lighter at 0.5 s and at 2 s, and the recording stops at 5 s.
import AVFoundation

let recordings: [(name: String, type: AVFileType, codec: AVVideoCodecType)] = [
	("still.mp4", .mp4, .h264),
	("still-hevc.mp4", .mp4, .hevc),
	("still-prores.mov", .mov, .proRes422),
]
let width = 320
let height = 240

// The recorder's times come from the system clock, so they don't start at 0.
func time(_ seconds: Double) -> CMTime {
	CMTime(seconds: 1000 + seconds, preferredTimescale: 1_000_000_000)
}

func makeFrame(gray: Int32) -> CVPixelBuffer {
	var buffer: CVPixelBuffer!
	CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, nil, &buffer)
	CVPixelBufferLockBaseAddress(buffer, [])
	memset(CVPixelBufferGetBaseAddress(buffer)!, gray, CVPixelBufferGetDataSize(buffer))
	CVPixelBufferUnlockBaseAddress(buffer, [])
	return buffer
}

for recording in recordings {
	let url = URL(fileURLWithPath: "test/fixtures/\(recording.name)")
	try? FileManager.default.removeItem(at: url)

	let writer = try AVAssetWriter(outputURL: url, fileType: recording.type)
	let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
		AVVideoCodecKey: recording.codec,
		AVVideoWidthKey: width,
		AVVideoHeightKey: height,
	])
	input.expectsMediaDataInRealTime = true
	let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
	writer.add(input)
	guard writer.startWriting() else {
		fatalError("\(recording.name): \(String(describing: writer.error))")
	}

	writer.startSession(atSourceTime: time(0))
	for (seconds, gray) in [(0, 40), (0.5, 120), (2, 200), (5, 200)] as [(Double, Int32)] {
		while !input.isReadyForMoreMediaData {
			usleep(1000)
		}

		adaptor.append(makeFrame(gray: gray), withPresentationTime: time(seconds))
	}

	writer.endSession(atSourceTime: time(5))
	input.markAsFinished()
	let isDone = DispatchSemaphore(value: 0)
	writer.finishWriting { isDone.signal() }
	isDone.wait()
	guard writer.status == .completed else {
		fatalError("\(recording.name): \(String(describing: writer.error))")
	}
}
