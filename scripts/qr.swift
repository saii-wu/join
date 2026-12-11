// Usage: swift qr.swift <text> <out.png> <sizePx>
// Renders a QR code with CoreImage (error correction H, 4-module quiet zone).
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count == 4, let size = Double(args[3]) else {
    FileHandle.standardError.write("usage: qr.swift <text> <out.png> <sizePx>\n".data(using: .utf8)!)
    exit(2)
}

let filter = CIFilter.qrCodeGenerator()
filter.message = Data(args[1].utf8)
filter.correctionLevel = "H"
guard let code = filter.outputImage else { exit(1) }

// Quiet zone of 4 modules, then scale with nearest-neighbour so edges stay sharp.
let modules = code.extent.width
let quiet = 4.0
let total = modules + quiet * 2
let white = CIImage(color: CIColor.white).cropped(to: CGRect(x: -quiet, y: -quiet, width: total, height: total))
let framed = code.composited(over: white)
let scale = (size / total).rounded(.down)
let scaled = framed
    .transformed(by: CGAffineTransform(translationX: quiet, y: quiet))
    .samplingNearest()
    .transformed(by: CGAffineTransform(scaleX: scale, y: scale))

let ctx = CIContext()
guard let cg = ctx.createCGImage(scaled, from: scaled.extent),
      let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)
else { exit(1) }
CGImageDestinationAddImage(dest, cg, nil)
guard CGImageDestinationFinalize(dest) else { exit(1) }
print("modules=\(Int(modules)) px=\(cg.width)")
