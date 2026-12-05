import AppKit
import ImageIO
import UniformTypeIdentifiers
import simd

enum ReliefDisplay {
    static let width = 1080
    static let height = 1440

    enum RenderError: LocalizedError {
        case template, artwork, original, aspectRatio, output, sourceConflict
        var errorDescription: String? {
            switch self {
            case .template: "无法读取展示图模板，请检查应用安装。"
            case .artwork: "无法读取成品正面照。"
            case .original: "无法读取原始照片。"
            case .aspectRatio: "请选择已裁好的方形成品正面照。"
            case .output: "无法生成展示图 PNG。"
            case .sourceConflict: "请选择其他文件名，以免覆盖原始素材。"
            }
        }
    }

    @MainActor
    static func loadImage(_ url: URL) -> CGImage? {
        CustomizationCover.load(url, fitting: CGSize(width: 1000, height: 1000))
    }

    @MainActor
    static func render(artwork: CGImage, original: CGImage, scene: ReliefDisplayScene = .hands,
                       template: URL? = nil) throws -> Data {
        guard let template = template ?? Bundle.main.url(forResource: scene.stageResource, withExtension: "png"),
              let source = CGImageSourceCreateWithURL(template as CFURL, nil),
              let base = CGImageSourceCreateImageAtIndex(source, 0, nil),
              base.width == 1086, base.height == 1448,
              var stage = DisplayPixels(base) else { throw RenderError.template }
        guard let painting = DisplayPixels(artwork) else { throw RenderError.artwork }
        guard let photo = DisplayPixels(original) else { throw RenderError.original }
        guard abs(Double(artwork.width) / Double(artwork.height) - 1) <= 0.035
        else { throw RenderError.aspectRatio }
        let palette = Palette(painting)
        if let surfaces = scene.surfaces {
            let dx = 390.0 / Double(stage.width)
            let dy = 520.0 / Double(stage.height)
            for y in 0..<stage.height {
                for x in 0..<stage.width {
                    let index = (y * stage.width + x) * 4
                    let color = stage.rgb(at: index)
                    let weight = scene.backdropWeight(x: Double(x)*dx, y: Double(y)*dy, color: color)
                    if weight > 0 {
                        stage.set(index, to: mix(color, palette.wall(color), strength: weight))
                    }
                }
            }
            surfaces.art.draw(into: &stage) { painting.sample($0) }
            surfaces.photo.draw(into: &stage) { photo.fittedSample($0, aspectRatio: surfaces.photo.aspectRatio) }
        } else {
            composeHands(into: &stage, painting: painting, photo: photo, palette: palette)
        }

        let data = NSMutableData()
        guard let picture = stage.image(),
              let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                     bytesPerRow: 0, space: DisplayPixels.colorSpace,
                                     bitmapInfo: DisplayPixels.format.rawValue),
              let encoder = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
        else { throw RenderError.output }
        canvas.interpolationQuality = .high
        canvas.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let output = canvas.makeImage() else { throw RenderError.output }
        CGImageDestinationAddImage(encoder, output, nil)
        guard CGImageDestinationFinalize(encoder) else { throw RenderError.output }
        return data as Data
    }

    private static func composeHands(into stage: inout DisplayPixels, painting: DisplayPixels,
                                     photo: DisplayPixels, palette: Palette) {
        let artworkTransform = Plane([CGPoint(x: 236, y: 333), CGPoint(x: 956, y: 333),
                                      CGPoint(x: 952, y: 1039), CGPoint(x: 242, y: 1037)]).inverse
        let photoTransform = Plane([CGPoint(x: 31, y: 1120), CGPoint(x: 219, y: 1100),
                                    CGPoint(x: 270, y: 1311), CGPoint(x: 74, y: 1333)]).inverse

        for y in 0..<stage.height {
            for x in 0..<stage.width {
                let index = (y * stage.width + x) * 4
                let baseColor = stage.rgb(at: index)
                let point = CGPoint(x: Double(x) + 0.5, y: Double(y) + 0.5)
                let cyanKey = min(baseColor.y, baseColor.z) - baseColor.x
                let magentaKey = min(baseColor.x, baseColor.z) - baseColor.y

                if (232...961).contains(x), (329...1043).contains(y), cyanKey > 0.022 {
                    let uv = bounded(artworkTransform.project(point))
                    let color = painting.sample(uv)
                    stage.set(index, to: mix(baseColor, color, strength: smooth((cyanKey - 0.02) / 0.10)))
                } else if (23...278).contains(x), (1093...1340).contains(y), magentaKey > 0.022 {
                    let uv = bounded(photoTransform.project(point))
                    let color = photo.fittedSample(uv)
                    stage.set(index, to: mix(baseColor, color, strength: smooth((magentaKey - 0.02) / 0.10)))
                } else if y < 688 {
                    // Keep the dried stems and the ceramic vase outside the main color wash.
                    let vase = smooth((Double(y) - 486) / 43) * (1 - smooth((Double(x) - 105) / 37))
                    let stems = 1 - 0.62 * smooth((baseColor.x - baseColor.z - 0.16) / 0.14)
                    let tabletop = 662 + Double(x) * 0.013
                    let mask = (1 - vase) * stems * (1 - smooth((Double(y) - tabletop) / 9))
                    stage.set(index, to: mix(baseColor, palette.wall(baseColor), strength: mask))
                } else if x < 222, (746...1046).contains(y) {
                    let mask = linenMask(point, color: baseColor)
                    stage.set(index, to: mix(baseColor, palette.linen(baseColor), strength: mask))
                }
            }
        }
    }

    private static func linenMask(_ p: CGPoint, color: RGB) -> Double {
        let x = p.x, y = p.y
        let upper = 752 + x * 0.56
        let lower = 1041 - x * 0.77
        let outline = smooth((y - upper) / 35) * smooth((lower - y) / 35)
        let neutral = 1 - smooth((color.x - color.z - 0.09) / 0.15)
        return outline * neutral
    }
}

private typealias RGB = SIMD3<Double>

private func bounded(_ point: CGPoint) -> CGPoint {
    CGPoint(x: min(1, max(0, point.x)), y: min(1, max(0, point.y)))
}

private func smooth(_ t: Double) -> Double {
    let x = min(1, max(0, t))
    return x * x * (3 - 2 * x)
}

private func mix(_ left: RGB, _ right: RGB, strength: Double) -> RGB {
    left + (right - left) * strength
}

private func lightness(_ color: RGB) -> Double {
    simd_dot(color, RGB(0.2126, 0.7152, 0.0722))
}

private struct DisplayPixels {
    static let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    static let format = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
        .union(.byteOrder32Big)
    let width: Int
    let height: Int
    var bytes: [UInt8]

    init?(_ image: CGImage) {
        width = image.width
        height = image.height
        guard let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                     bytesPerRow: width * 4, space: Self.colorSpace,
                                     bitmapInfo: Self.format.rawValue),
              let pointer = canvas.data else { return nil }
        canvas.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        bytes = Array(UnsafeBufferPointer(start: pointer.assumingMemoryBound(to: UInt8.self),
                                          count: width * height * 4))
    }

    func rgb(at i: Int) -> RGB {
        RGB(Double(bytes[i]), Double(bytes[i + 1]), Double(bytes[i + 2])) / 255
    }

    mutating func set(_ index: Int, to color: RGB) {
        for c in 0..<3 {
            bytes[index + c] = UInt8((min(1, max(0, color[c])) * 255).rounded())
        }
    }

    func sample(_ point: CGPoint, background: RGB = RGB(1, 1, 1)) -> RGB {
        let uv = bounded(point)
        let x = uv.x * Double(width - 1), y = uv.y * Double(height - 1)
        let x0 = Int(x), y0 = Int(y)
        let x1 = min(x0 + 1, width - 1), y1 = min(y0 + 1, height - 1)
        func at(_ x: Int, _ y: Int) -> RGB {
            let i = (y * width + x) * 4
            return rgb(at: i) + background * (1 - Double(bytes[i + 3]) / 255)
        }
        let top = mix(at(x0, y0), at(x1, y0), strength: x - Double(x0))
        let bottom = mix(at(x0, y1), at(x1, y1), strength: x - Double(x0))
        return mix(top, bottom, strength: y - Double(y0))
    }

    func fittedSample(_ uv: CGPoint, aspectRatio: Double = 1) -> RGB {
        let scale = Double(width) / Double(height) / aspectRatio
        let w = min(1, scale), h = min(1, 1 / scale)
        let x = (uv.x - 0.5) / w + 0.5
        let y = (uv.y - 0.5) / h + 0.5
        let paper = RGB(0.945, 0.934, 0.915)
        guard (0...1).contains(x), (0...1).contains(y) else { return paper }
        return sample(CGPoint(x: x, y: y), background: paper)
    }

    func image() -> CGImage? {
        guard let provider = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
        return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                       bytesPerRow: width * 4, space: Self.colorSpace, bitmapInfo: Self.format,
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}

private struct Palette {
    let tint: RGB
    let wallShift: Double

    init(_ artwork: DisplayPixels) {
        var hues = [RGB](repeating: .zero, count: 12)
        var votes = [Double](repeating: 0, count: hues.count)
        var perimeterLight = 0.0
        var count = 0.0
        for y in 0..<36 {
            for x in 0..<36 where x < 6 || x >= 30 || y < 6 || y >= 30 {
                let uv = CGPoint(x: (Double(x) + 0.5) / 36, y: (Double(y) + 0.5) / 36)
                let color = artwork.sample(uv)
                let hi = max(color.x, color.y, color.z), lo = min(color.x, color.y, color.z)
                let chroma = hi - lo
                let luma = lightness(color)
                perimeterLight += luma
                count += 1
                guard chroma > 0.075, luma > 0.11, luma < 0.94 else { continue }
                let a = (2 * color.x - color.y - color.z) / 2
                let b = (color.y - color.z) * 0.866
                let angle = atan2(b, a) + .pi
                let center = Int(angle / (2 * .pi) * Double(hues.count)) % hues.count
                let edgeDistance = min(x, 35 - x)
                let sideWeight = 1.55 - Double(edgeDistance) * 0.08
                let coolWeight = color.z - color.x > 0.09 ? 1.17 : 1.0
                let weight = chroma * chroma * max(0.75, sideWeight) * coolWeight
                for (offset, share) in [(-1, 0.45), (0, 1.0), (1, 0.45)] {
                    let j = (center + offset + hues.count) % hues.count
                    votes[j] += weight * share
                    hues[j] += (color - RGB(repeating: luma)) * (weight * share)
                }
            }
        }
        let dominant = votes.indices.max { votes[$0] < votes[$1] }!
        var choice = dominant
        if hues[dominant].x > 0, hues[dominant].z < -0.075 * votes[dominant] {
            // The warm wood already complements gold. Use a substantial cool accent if present.
            let cool = votes.indices.filter { hues[$0].z - hues[$0].x > 0.12 * votes[$0] }
            if let accent = cool.max(by: { votes[$0] < votes[$1] }), votes[accent] >= 0.32 * votes[dominant] {
                choice = accent
            }
        }
        let influence = smooth((votes[choice] / count - 0.001) / 0.014)
        tint = votes[choice] > 0 ? hues[choice] / votes[choice] * influence : .zero
        // Pale artwork edges need a little darker wall for separation.
        wallShift = -0.072 * smooth((perimeterLight / count - 0.61) / 0.29)
    }

    func wall(_ base: RGB) -> RGB {
        let luma = lightness(base)
        let lift = (luma - 0.76) * 0.08
        return RGB(repeating: luma + lift + wallShift)
            + RGB(0.027, 0.011, -0.015) + tint * 0.25
    }

    func linen(_ base: RGB) -> RGB {
        let luma = lightness(base)
        return RGB(repeating: luma) + RGB(0.033, 0.014, -0.019) + tint * 0.33
    }
}

private struct Plane {
    private let matrix: simd_double3x3

    init(_ points: [CGPoint]) {
        let p = points[0], q = points[1], r = points[2], s = points[3]
        let dx1 = q.x - r.x, dx2 = s.x - r.x, dx3 = p.x - q.x + r.x - s.x
        let dy1 = q.y - r.y, dy2 = s.y - r.y, dy3 = p.y - q.y + r.y - s.y
        let determinant = dx1 * dy2 - dx2 * dy1
        let g = (dx3 * dy2 - dx2 * dy3) / determinant
        let h = (dx1 * dy3 - dx3 * dy1) / determinant
        matrix = simd_double3x3(
            SIMD3(q.x - p.x + g * q.x, q.y - p.y + g * q.y, g),
            SIMD3(s.x - p.x + h * s.x, s.y - p.y + h * s.y, h),
            SIMD3(p.x, p.y, 1)
        )
    }

    private init(matrix: simd_double3x3) {
        self.matrix = matrix
    }

    var inverse: Plane { Plane(matrix: matrix.inverse) }

    func project(_ point: CGPoint) -> CGPoint {
        let xyz = matrix * SIMD3(Double(point.x), Double(point.y), 1)
        return CGPoint(x: xyz.x / xyz.z, y: xyz.y / xyz.z)
    }
}

enum ReliefDisplayScene: String, CaseIterable {
    case hands, shelf, album, sofa, texture

    var title: String {
        switch self {
        case .hands: "双手托画"
        case .shelf: "搁板"
        case .album: "相册"
        case .sofa: "沙发"
        case .texture: "侧光"
        }
    }

    var assetPrefix: String {
        self == .hands ? "relief-display" : "relief-display-\(rawValue)"
    }

    var stageResource: String { "\(assetPrefix)-stage" }
    var previewResource: String { "\(assetPrefix)-preview" }

    // Coordinates are measured on each approved 390 × 520 composition preview.
    fileprivate var surfaces: (art: SceneSurface, photo: SceneSurface)? {
        switch self {
        case .hands:
            nil
        case .shelf:
            (
                SceneSurface([79, 82, 346.8, 82.2, 350.6, 372.8, 80.2, 373.4],
                             outline: [79, 82, 346.8, 82.2, 348, 186,
                                       345.9, 199, 346.3, 216, 348.9, 240, 350.6, 372.8, 80.2, 373.4]),
                SceneSurface([12.5, 289.3, 72.9, 287.9, 76.3, 371.7, 15.3, 372.8])
            )
        case .album:
            (
                SceneSurface([115.5, 56.3, 369.4, 54.5, 369.6, 312.8, 116.5, 304.6]),
                SceneSurface([61.1, 347.2, 159.1, 355.3, 138.2, 456.7, 31.3, 440])
            )
        case .sofa:
            (
                SceneSurface([89.9, 78.2, 371.5, 78.2, 371.5, 360.8, 90, 360.8],
                             outline: [89.9, 78.2, 371.5, 78.2, 371.3, 306,
                                       368, 311, 365.8, 319, 365.1, 339, 361.8, 360.8,
                                       95.8, 360.8, 94.4, 345, 93.2, 326, 91.5, 313, 89.9, 305]),
                SceneSurface([7.8, 219, 69.4, 214.2, 75.9, 287.4, 14.6, 292.3])
            )
        case .texture:
            (
                SceneSurface([103, 78.1, 368.7, 62.1, 361.7, 388.7, 93.9, 362.1],
                             outline: [103, 78.1, 368.7, 62.1, 361.7, 388.7, 99.2, 362.6,
                                       92.8, 301, 95, 301]),
                SceneSurface([17.8, 312.8, 88.4, 305.8, 100.6, 397.9, 29.3, 408.7])
            )
        }
    }

    fileprivate func backdropWeight(x: Double, y: Double, color: RGB) -> Double {
        let nearNeutralOrCool = 1 - 0.78 * smooth((color.x - color.z - 0.07) / 0.23)
        switch self {
        case .hands:
            return 0
        case .shelf:
            let handShelter = smooth((x - 341) / 24) * smooth((y - 177) / 22) * (1 - smooth((y - 355) / 26))
            let highWall = 1 - smooth((y - 363) / 12)
            let lowWall = smooth((y - 397) / 18) * (1 - smooth((y - 477) / 18))
            return max(highWall, lowWall) * (1 - handShelter) * nearNeutralOrCool * 0.74
        case .album:
            let curtain = smooth((x - 209) / 17) * (1 - smooth((y - 219) / 19))
            let fabric = smooth((x - 314) / 39) * smooth((y - 397) / 41)
            return max(curtain, fabric) * nearNeutralOrCool * 0.69
        case .sofa:
            let wall = smooth((x - 139) / 35) * (1 - smooth((y - 22) / 22))
            return wall * nearNeutralOrCool * 0.62
        case .texture:
            let wall = smooth((x - 84) / 24) * (1 - smooth((y - 367) / 20))
            return wall * nearNeutralOrCool * 0.74
        }
    }
}

private struct SceneSurface {
    let outline: [CGPoint]
    let transform: Plane
    let aspectRatio: Double

    init(_ corners: [Double], outline: [Double]? = nil) {
        func points(_ values: [Double]) -> [CGPoint] {
            stride(from: 0, to: values.count, by: 2).map { CGPoint(x: values[$0], y: values[$0+1]) }
        }
        self.outline = points(outline ?? corners)
        let quad = points(corners)
        transform = Plane(quad).inverse
        func distance(_ a: CGPoint, _ b: CGPoint) -> Double { hypot(a.x - b.x, a.y - b.y) }
        aspectRatio = (distance(quad[0], quad[1]) + distance(quad[3], quad[2]))
            / (distance(quad[0], quad[3]) + distance(quad[1], quad[2]))
    }

    func draw(into stage: inout DisplayPixels, colorAt: (CGPoint) -> RGB) {
        let dx = 390.0 / Double(stage.width)
        let dy = 520.0 / Double(stage.height)
        let xs = outline.map(\.x), ys = outline.map(\.y)
        let xmin = max(0, Int(xs.min()! / dx) - 2)
        let ymin = max(0, Int(ys.min()! / dy) - 2)
        let xmax = min(stage.width, Int(xs.max()! / dx) + 3)
        let ymax = min(stage.height, Int(ys.max()! / dy) + 3)

        for y in ymin..<ymax {
            for x in xmin..<xmax {
                let point = CGPoint(x: (Double(x) + 0.5) * dx, y: (Double(y) + 0.5) * dy)
                let alpha = coverage(at: point)
                guard alpha > 0 else { continue }
                let coordinate = bounded(transform.project(point))
                let index = (y * stage.width + x) * 4
                stage.set(index, to: mix(stage.rgb(at: index), colorAt(coordinate), strength: alpha))
            }
        }
    }

    private func coverage(at p: CGPoint) -> Double {
        var inside = false
        var distance = 1.0
        for i in outline.indices {
            let a = outline[i], b = outline[(i + 1) % outline.count]
            let dx = b.x - a.x, dy = b.y - a.y
            if (a.y > p.y) != (b.y > p.y), p.x < a.x + (p.y - a.y) * dx / dy {
                inside.toggle()
            }
            let t = max(0, min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx*dx + dy*dy)))
            let ex = (p.x - a.x) - t*dx, ey = (p.y - a.y) - t*dy
            distance = min(distance, ex*ex + ey*ey)
        }
        let signedDistance = (inside ? 1.0 : -1.0) * sqrt(distance)
        return smooth((signedDistance + 0.20) / 0.40)
    }
}
