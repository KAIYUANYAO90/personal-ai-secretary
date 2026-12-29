import Foundation
import Vision
import AppKit

struct OCRResponse: Encodable {
    let ok: Bool
    let text: String?
    let line_count: Int?
    let error: String?
}

func emit(_ res: OCRResponse, exitCode: Int32 = 0) -> Never {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    if let data = try? encoder.encode(res), let str = String(data: data, encoding: .utf8) {
        print(str)
    }
    exit(exitCode)
}

guard CommandLine.arguments.count >= 2 else {
    emit(OCRResponse(ok: false, text: nil, line_count: nil, error: "Usage: vision-ocr <image_path>"), exitCode: 1)
}

let imagePath = CommandLine.arguments[1]
let imageURL = URL(fileURLWithPath: imagePath)

guard let image = NSImage(contentsOf: imageURL) else {
    emit(OCRResponse(ok: false, text: nil, line_count: nil, error: "Unable to open image: \(imagePath)"), exitCode: 1)
}

var proposedRect = CGRect(origin: .zero, size: image.size)
guard let cgImage = image.cgImage(forProposedRect: &proposedRect, context: nil, hints: nil) else {
    emit(OCRResponse(ok: false, text: nil, line_count: nil, error: "Unable to convert image to CGImage"), exitCode: 1)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
    let observations = request.results ?? []
    let lines = observations.compactMap { $0.topCandidates(1).first?.string }
    emit(OCRResponse(ok: true, text: lines.joined(separator: "\n"), line_count: lines.count, error: nil))
} catch {
    emit(OCRResponse(ok: false, text: nil, line_count: nil, error: error.localizedDescription), exitCode: 1)
}
