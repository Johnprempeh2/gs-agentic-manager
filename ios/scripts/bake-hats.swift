// Draws what a gem can wear once, in 3D and in the same light as the stones, so the app and the server only colour it.
//   xcrun --sdk macosx swiftc -Ounchecked bake-hats.swift -o bake-hats && ./bake-hats <folder> [--turn] [name …]
// Writes wear-<name>.hat, or with --turn wear-<name>-turn.heic with seventeen views. Both have five planes:
// how lit it is, what it is made of (0 its own colour, 128 dark, 255 its second colour), shine, shape, and the shadow under it.
import Foundation
import ImageIO
import simd
import UniformTypeIdentifiers
typealias V = SIMD3<Float>
typealias P2 = SIMD2<Float>
let turning = CommandLine.arguments.contains("--turn")
let out = turning ? 256 : 512, ss = turning ? 2 : 3, N = out * ss
func sm(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = min(1, max(0, (x-a)/(b-a))); return t*t*(3-2*t) }
func fract(_ x: Float) -> Float { x - x.rounded(.down) }

// MARK: Solids, as how far a point is from them. y is up, z towards us, and the hat stands on y = 0.
func cylinder(_ p: V, _ r: Float, _ h: Float, _ round: Float) -> Float { let d = P2(length(P2(p.x,p.z))-r+round, abs(p.y)-h+round); return min(max(d.x,d.y),0)+length(simd_max(d,.zero))-round }
func box(_ p: V, _ b: V, _ r: Float) -> Float { let q = abs(p)-b+r; return length(simd_max(q,.zero))+min(max(q.x,max(q.y,q.z)),0)-r }
func flat(_ q: P2, _ r: Float) -> Float { length(simd_max(q,.zero))+min(max(q.x,q.y),0)-r }
func torus(_ p: V, _ R: Float, _ r: Float) -> Float { length(P2(length(P2(p.x,p.z))-R,p.y))-r }
func ellipsoid(_ p: V, _ r: V) -> Float { let a = length(p/r), b = length(p/(r*r)); return b < 1e-6 ? -r.min() : a*(a-1)/b }
func rod(_ p: V, _ a: V, _ b: V, _ r: Float) -> Float { let pa = p-a, ba = b-a; return length(pa-ba*min(1,max(0,dot(pa,ba)/dot(ba,ba))))-r }
func join(_ a: Float, _ b: Float, _ k: Float) -> Float { let h = max(k-abs(a-b),0)/k; return min(a,b)-h*h*k/4 }
func rx(_ p: V, _ a: Float) -> V { V(p.x, p.y*cos(a)-p.z*sin(a), p.y*sin(a)+p.z*cos(a)) }
func ry(_ p: V, _ a: Float) -> V { V(p.x*cos(a)+p.z*sin(a), p.y, -p.x*sin(a)+p.z*cos(a)) }
func rz(_ p: V, _ a: Float) -> V { V(p.x*cos(a)-p.y*sin(a), p.x*sin(a)+p.y*cos(a), p.z) }

let own: Float = 0, dark: Float = 0.5, second: Float = 1
struct Hat { var at: P2 = [50,78], scale: Float = 2, roll: Float = 0, pitch: Float = 0.24, turn: Float = 0.35, gloss: Float = 0.5 }
let hats: [String: Hat] = [
    "headphones": Hat(at: [50,60], scale: 1.15, pitch: 0.05, turn: 0, gloss: 0.55), "beanie": Hat(scale: 1.9, roll: -0.06, pitch: 0.2, gloss: 0),
    "cap": Hat(roll: 0.05, pitch: 0.26, turn: -0.38, gloss: 0.06), "hardhat": Hat(roll: -0.05, pitch: 0.24, turn: -0.3, gloss: 0.8),
    "graduation": Hat(roll: 0.06, pitch: 0.34, gloss: 0.22), "tophat": Hat(roll: -0.13, pitch: 0.26, gloss: 0.5),
    "crown": Hat(roll: 0.08, pitch: 0.24, gloss: 1), "party": Hat(roll: 0.14, pitch: 0.18, turn: 0.2, gloss: 0.35),
]
func scene(_ name: String, _ p: V) -> (Float, Float) {
    var best: (Float, Float) = (1e9, 0)
    func add(_ d: Float, _ made: Float) { if d < best.0 { best = (d, made) } }
    let around = atan2(p.x,p.z), out = length(P2(p.x,p.z))
    switch name {
    case "crown":
        let n: Float = 7, place = around/(2 * .pi)*n, between = abs(fract(place+0.5)-0.5)*2
        add(max(max(abs(out-15.5-p.y*0.16)-0.9, p.y-4.5-9.5*pow(1-between,1.15))*0.62, -p.y), own)
        add(torus(p-V(0,0.6,0),15.9,1.35), own); add(torus(p-V(0,4.2,0),16.4,0.55), own)
        let k = place.rounded()/n*2 * .pi, g = ((place-0.5).rounded()+0.5)/n*2 * .pi
        add(length(p-V(sin(k)*18.2,15.6,cos(k)*18.2))-1.75, second); add(length(p-V(sin(g)*16.5,2.5,cos(g)*16.5))-1.35, second)
    case "beanie":
        let rib = cos(around*46)
        add(flat(P2(out-19.2-0.32*rib,abs(p.y-2.6)-2.6),1.3)*0.8, second)
        add(max(ellipsoid(p-V(0,3,0),V(18.2,17.5,18.2))-0.2*rib,2-p.y)*0.8, own)
        add((length(p-V(0,22.3,0))-5-0.45*sin(p.x*2.6)*sin(p.y*2.6)*sin(p.z*2.6))*0.7, second)
    case "cap":
        let seam = 0.16*sm(0.93,1,abs(cos(around*3)))
        add(max(ellipsoid(p-V(0,1,0),V(17.4,15.5,17.8))+seam,-p.y)*0.85, own)
        let brim = p-V(0,1.9-0.011*p.x*p.x-0.009*max(0,p.z-10)*max(0,p.z-10),11)
        add(max(cylinder(brim/V(1,1,1.06),17.3,0.8,0.7),4-p.z)*0.62, second); add(ellipsoid(p-V(0,16.6,0),V(1.9,1.1,1.9)), second)
    case "hardhat":
        let ridge = 1.3*sm(3.1,2.1,abs(p.x))+0.8*sm(1.6,0.8,abs(abs(p.x)-7.6))
        add(join(max(ellipsoid(p-V(0,0.5,0),V(17.2,15.5,18.6))-ridge*sm(0,5,p.y),-p.y)*0.7, cylinder((p-V(0,0.9-0.004*p.x*p.x,1.6))/V(1,1,1.12),20.6,0.85,0.8)*0.85, 1.6), own)
        add(torus(p-V(0,2.2,0.3),18.3,0.7), dark)
    case "graduation":
        add(box(ry(p-V(0,13.4,0), .pi/4),V(17.5,0.9,17.5),0.5), own); add(cylinder(p-V(0,6.3,0),14.2+0.1*(6.3-p.y),6.4,1.2), dark)
        let corner = V(17,14.7,10.5), end = V(18.2,6,12)
        add(cylinder(p-V(0,14.8,0),1.6,0.7,0.5), second); add(rod(p,V(0,14.9,0),corner,0.5), second); add(rod(p,corner,end,0.5), second); add(cylinder(p-end+V(0,2.6,0),1.5,2.8,0.9), second)
    case "tophat":
        add(join(cylinder(p-V(0,0.9+0.006*p.x*p.x,0),22.5,0.9,0.8)*0.8, cylinder(p-V(0,11.5,0),14.2+0.006*(p.y-10)*(p.y-10),10.8,1)*0.9, 2), own); add(cylinder(p-V(0,4,0),15.2,2.3,0.4), second)
    case "party":
        let up = min(1,max(0,p.y/23)), cone = max((out-12.6*(1-up))*0.87,max(-p.y,p.y-23))
        add(cone*0.9, fract(p.y/7.4+around/(2 * .pi)) < 0.42 ? second : own)
        add((torus(p-V(0,0.5,0),12.9,1.5)-0.35*cos(around*16))*0.75, second); add((length(p-V(0,23.4,0))-3-0.5*sin(p.x*3.4)*sin(p.y*3.4)*sin(p.z*3.4))*0.65, second)
    default: // headphones: half a ring over the stone, and a cup on each side
        let R: Float = 37.5, ring = P2(length(P2(p.x,max(p.y,-3)))-R,p.z)
        add(max(flat(abs(ring)-P2(0.9,3.4),0.9),-(p.y+4)), own); add(max(length(simd_max(abs(ring+P2(1.4,0))-P2(0.8,2.5),.zero))-1.2,22-p.y), dark)
        let cup = V((p.y+4)/1.18,abs(p.x)-R-0.3,p.z)
        add(cylinder(cup,9.4,3,2.2)*0.9, own); add(cylinder(cup+V(0,4.2,0),8.6,2.2,2)*0.9, dark); add(torus(cup-V(0,3,0),6,0.7)*0.8, second)
    }
    return best
}
// The photo studio of bake-gems.swift.
func studio(_ d: V) -> Float {
    var l: Float = 0.20 + 0.25*sm(-0.6,0.9,d.y)
    l += 1.7*sm(0.60,0.86,dot(d,normalize(V(-0.55,0.72,0.48)))); l += 1.1*sm(0.80,0.95,dot(d,normalize(V(0.92,0.18,0.35))))
    return l + 0.7*sm(0.55,0.95,dot(d,normalize(V(0.15,-0.85,0.35)))) }
func blur(_ f: [Float], _ r: Int) -> [Float] { var m = f
    for _ in 0..<3 { for (dx,dy) in [(1,0),(0,1)] { var o = m; for y in 0..<out { for x in 0..<out { var s: Float = 0; for k in -r...r { s += m[min(out-1,max(0,y+k*dy))*out+min(out-1,max(0,x+k*dx))] }; o[y*out+x] = s/Float(2*r+1) } }; m = o } }
    return m }
/// Five planes, one after another. `turned` is how far the gem under it has turned, in radians.
func bake(_ name: String, turned: Float) -> [UInt8] {
    let hat = hats[name]!
    func map(_ v: V) -> (Float, Float) { scene(name, ry(rx(rz(ry(v,-turned),hat.roll),-hat.pitch),hat.turn)) }
    var buf = [SIMD4<Float>](repeating: .zero, count: N*N)
    buf.withUnsafeMutableBufferPointer { b in nonisolated(unsafe) let b = b
        DispatchQueue.concurrentPerform(iterations: N) { y in for x in 0..<N {
            let size = 100/Float(N)
            var p = V(((Float(x)+0.5)*size-hat.at.x)/hat.scale, (hat.at.y-(Float(y)+0.5)*size)/hat.scale, 46), made: Float = -1
            for _ in 0..<220 { let (d,m) = map(p); if d < 0.015 { made = m; break }; p.z -= d*0.85; if p.z < -46 { break } }
            guard made >= 0 else { continue }
            let e: Float = 0.03; func f(_ v: V) -> Float { map(v).0 }
            let n = normalize(V(f(p+V(e,0,0))-f(p-V(e,0,0)), f(p+V(0,e,0))-f(p-V(0,e,0)), f(p+V(0,0,e))-f(p-V(0,0,e))))
            var open: Float = 1; for k in 1...5 { let s = Float(k)*1.1; open -= max(0,s-f(p+n*s))/s*0.5/Float(k) }; open = max(0.25,open)
            let sun = normalize(V(-0.48,0.74,0.62)); var lit: Float = 1, t: Float = 0.6
            for _ in 0..<40 { let d = f(p+n*0.15+sun*t); lit = min(lit,7*d/t); if lit < 0 { lit = 0; break }; t += max(0.25,d); if t > 45 { break } }; lit = sm(0,1,lit)
            let light = pow(max(0,dot(n,sun)*0.6+0.4),1.5)*1.15*(0.35+0.65*lit) + (0.30+0.22*n.y+0.14*max(0,dot(n,normalize(V(0.9,0.1,0.4)))))*open*0.9
            let gloss = made == second ? min(1,hat.gloss+(hat.gloss > 0.1 ? 0.25 : 0)) : hat.gloss, edge = 0.04+0.96*pow(1-max(0,n.z),5)
            let shine = max(0,studio(reflect(V(0,0,-1),n:n))-0.35)*(0.10+edge*0.8)*gloss*open*(0.5+0.5*lit)
            b[y*N+x] = SIMD4(pow(light,1/1.6)/1.5, made, pow(shine,1/1.6), 1) } } }
    var planes = [[Float]](repeating: [Float](repeating: 0, count: out*out), count: 4)
    for y in 0..<out { for x in 0..<out { var s = SIMD4<Float>.zero; for j in 0..<ss { for i in 0..<ss { s += buf[(y*ss+j)*N+x*ss+i] } }; guard s.w > 0 else { continue }
        for k in 0..<3 { planes[k][y*out+x] = s[k]/s.w }; planes[3][y*out+x] = s.w/Float(ss*ss) } }
    let unit = Float(out)/100*hat.scale, soft = blur(planes[3],Int(1.3*unit)), down = Int(2.6*unit)
    planes.append((0..<out*out).map { $0 >= down*out ? soft[$0-down*out] : 0 })
    return planes.flatMap { $0.map { UInt8(min(255,max(0,$0*255))) } } }

let folder = URL(fileURLWithPath: CommandLine.arguments[1]), named = CommandLine.arguments.dropFirst(2).filter { $0 != "--turn" }
for name in named.isEmpty ? hats.keys.sorted() : Array(named) {
    guard turning else {
        // The last bits only cost space: nobody can see them.
        let planes = bake(name, turned: 0), keep: [UInt8] = [0xFC,0xF0,0xF8,0xFF,0xF0]
        try (Data(planes.enumerated().map { $1 & keep[$0/(out*out)] }) as NSData).compressed(using: .zlib).write(to: folder.appendingPathComponent("wear-\(name).hat")); continue
    }
    let turns = stride(from: -32, through: 32, by: 4).map { Float($0) }, wide = out*turns.count
    var sheet = [UInt8](repeating: 0, count: wide*out*5)
    for (i,degrees) in turns.enumerated() { let planes = bake(name, turned: degrees * .pi/180); for row in 0..<out*5 { for x in 0..<out { sheet[row*wide+i*out+x] = planes[row*out+x] } } }
    let image = CGImage(width: wide, height: out*5, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: wide, space: CGColorSpace(name: CGColorSpace.genericGrayGamma2_2)!, bitmapInfo: [], provider: CGDataProvider(data: Data(sheet) as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    let file = CGImageDestinationCreateWithURL(folder.appendingPathComponent("wear-\(name)-turn.heic") as CFURL, UTType.heic.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(file, image, [kCGImageDestinationLossyCompressionQuality: 0.6] as CFDictionary)
    guard CGImageDestinationFinalize(file) else { fatalError("\(name) was not written") }
}
