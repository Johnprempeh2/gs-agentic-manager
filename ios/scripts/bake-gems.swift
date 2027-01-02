import Foundation
import ImageIO
import simd
import UniformTypeIdentifiers
// Traces the light in each agent gem once and packs it for the app (GemArt.swift) and the server.
//   xcrun --sdk macosx swiftc -Ounchecked bake-gems.swift -o bake-gems && ./bake-gems <folder> [--turn] [--solid] [shape ...]
// With --turn it packs each stone seen from 17 sides instead (<shape>-turn.heic, for GemTurn.swift).
// With --solid it packs stones that let no light through (<shape>-solid.gem): what polished metal mirrors, the light on the
// skin of marble and agate, their gloss, and the shape.
// The shapes are the ones in packages/shared/src/gem-avatar.ts, given depth: outline, table and facets as a height map with
// rounded edges, lit as a polished stone. Each file is 512 x 512 in four planes (raw deflate): light that came through,
// which way it leans (mixes the two colours), shine on the surface, and the shape.
typealias V = SIMD3<Float>; typealias P2 = SIMD2<Float>
func outline(_ cut: String) -> [P2] { var p: [P2] = []
    func poly(_ n: Int, _ rx: Float, _ ry: Float, _ rot: Float) { for i in 0..<n { let a = rot + Float(i)/Float(n)*2 * .pi; p.append([50+cos(a)*rx, 53+sin(a)*ry]) } }
    switch cut { case "round": poly(8, 37, 36, .pi/8); case "oval": poly(8, 30, 39, .pi/8); case "hexagon": poly(6, 38, 37, 0)
    case "emerald": p = [[29,20],[71,20],[84,33],[84,73],[71,86],[29,86],[16,73],[16,33]]
    case "cushion": for i in 0..<12 { let a = Float(i)/12*2 * .pi + .pi/12, c = cos(a), s = sin(a), k = 1/pow(pow(abs(c),3.2)+pow(abs(s),3.2),1/3.2); p.append([50+c*k*35, 53+s*k*34]) }
    case "heart": for i in 0..<12 { let t = Float(i)/12*2 * .pi, x = 16*pow(sin(t),3), y = 13*cos(t)-5*cos(2*t)-2*cos(3*t)-cos(4*t); p.append([50+x*2.35, 49-y*2.35]) }
    case "pear": p = [[50,13],[59,24],[70,37],[79,52],[78,69],[67,82],[50,87],[33,82],[22,69],[21,52],[30,37],[41,24]]
    case "trillion": p = [[41,16],[59,16],[70,34],[88,68],[80,82],[60,84.5],[40,84.5],[20,82],[12,68],[30,34]]
    case "star": for i in 0..<10 { let a = -Float.pi/2 + Float(i)/10*2 * .pi, k: Float = i % 2 == 0 ? 42 : 27; p.append([50+cos(a)*k, 54+sin(a)*k]) }
    case "cat": p = [[25,12],[40,25],[60,25],[75,12],[83,35],[86,56],[78,77],[62,88],[38,88],[22,77],[14,56],[17,35]]
    case "shield": p = [[17,21],[34,19],[50,13],[66,19],[83,21],[84,47],[74,70],[50,91],[26,70],[16,47]]
    case "flower": for i in 0..<36 { let a = Float(i)/36*2 * .pi - .pi/2, k: Float = 26+12*sqrt(abs(cos(3*(a + .pi/2)))); p.append([50+cos(a)*k, 53+sin(a)*k]) }
    default: p = [[32,18],[68,18],[86,40],[50,90],[14,40]] }
    return p }
func inTri(_ q: P2, _ a: P2, _ b: P2, _ c: P2) -> V? { let d = (b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y); if abs(d) < 1e-6 { return nil }
    let u = ((q.x-a.x)*(c.y-a.y)-(c.x-a.x)*(q.y-a.y))/d, v = ((b.x-a.x)*(q.y-a.y)-(q.x-a.x)*(b.y-a.y))/d; return u >= -1e-4 && v >= -1e-4 && u+v <= 1.0001 ? V(1-u-v,u,v) : nil }
typealias T3 = (V, V, V)
func faces(_ cut: String, back: Bool) -> [T3] {
    if cut == "brilliant" { let z: Float = back ? -1 : 1
        let A = V(32,18,2*z), B = V(50,18,5*z), C = V(68,18,2*z), D = V(14,40,0), E = V(41,40,(back ? 20 : 25)*z), F = V(59,40,(back ? 20 : 25)*z), G = V(86,40,0), H = V(50,90,0)
        return [(A,E,D),(A,B,E),(B,C,F),(C,G,F),(E,B,F),(D,E,H),(E,F,H),(F,G,H)] }
    if cut == "crystal" { let z: Float = back ? -1 : 1 // a quartz point: six tall sides under a pointed cap
        let t = V(47,9,2*z), a = V(25,33,0), b = V(40,41,20*z), c = V(62,40,20*z), d = V(75,31,0), e = V(25,76,0), f = V(40,86,18*z), g = V(62,85,18*z), h = V(75,74,0), u = V(48,92,2*z)
        return [(t,a,b),(t,b,c),(t,c,d),(a,e,f),(a,f,b),(b,f,g),(b,g,c),(c,g,h),(c,h,d),(e,u,f),(f,u,g),(g,u,h)] }
    if cut == "mountain" { let z: Float = back ? -1 : 1 // three peaks, with a quiet face in the middle
        let l = V(8,80,0), p = V(25,44,0), v = V(36,56,0), m = V(51,10,0), w = V(67,47,0), q = V(78,37,0), r = V(93,80,0), i = V(33,90,0), j = V(68,90,0)
        let a = V(28,66,13*z), t = V(51,38,19*z), b = V(77,62,13*z), c = V(33,79,19*z), d = V(68,79,19*z)
        return [(l,p,a),(p,v,a),(v,t,a),(m,v,t),(m,t,w),(w,t,b),(w,q,b),(q,r,b),(a,t,c),(c,t,d),(d,t,b),(b,r,d),(r,j,d),(c,d,j),(c,j,i),(l,c,i),(l,a,c)] }
    let P = outline(cut), n = P.count, c: P2 = [50, cut == "heart" ? 50 : cut == "pear" ? 57 : cut == "trillion" ? 58 : cut == "star" ? 55 : cut == "cat" ? 57 : cut == "shield" ? 48 : cut == "flower" ? 54 : 53], up: Float = back ? -30 : 17, k: Float = back ? 0.30 : 0.56, lift: Float = back ? 0 : 3
    let T = P.map { q in let w = P2(c.x+(q.x-c.x)*k, c.y-lift+(q.y-c.y)*k); return V(w.x, w.y, up) }
    var f: [T3] = []; for i in 0..<n { let j = (i+1)%n, a = V(P[i].x,P[i].y,0), b = V(P[j].x,P[j].y,0); f.append((a,b,T[j])); f.append((a,T[j],T[i])); f.append((T[i],T[j],V(c.x,c.y-lift,up))) }
    return f }
nonisolated(unsafe) var turn: Float = 0
func turned(_ v: V) -> V { V(50 + (v.x-50)*cos(turn) + v.z*sin(turn), v.y, v.z*cos(turn) - (v.x-50)*sin(turn)) }
func solid(_ cut: String) -> [T3] { [false, true].flatMap { faces(cut, back: $0) }.map { (turned($0.0), turned($0.1), turned($0.2)) } }
let turning = CommandLine.arguments.contains("--turn"), opaque = CommandLine.arguments.contains("--solid"), kind = opaque ? "-solid" : ""
let out = turning ? 320 : 512, ss = 2, N = out*ss, scale = Float(100)/Float(N)
func blur(_ s: [Float], _ sigma: Float) -> [Float] { let r = Int(ceil(sigma*3)); var w = (-r...r).map { exp(-Float($0*$0)/(2*sigma*sigma)) }; let t = w.reduce(0,+); w = w.map { $0/t }
    func pass(_ s: [Float], _ dx: Int, _ dy: Int) -> [Float] { var o = [Float](repeating: 0, count: N*N); o.withUnsafeMutableBufferPointer { b in nonisolated(unsafe) let b = b; s.withUnsafeBufferPointer { s in nonisolated(unsafe) let s = s
        DispatchQueue.concurrentPerform(iterations: N) { y in for x in 0..<N { var a: Float = 0; for i in -r...r { let X = min(N-1,max(0,x+i*dx)), Y = min(N-1,max(0,y+i*dy)); a += s[Y*N+X]*w[i+r] }; b[y*N+x] = a } } } }; return o }
    return pass(pass(s,1,0),0,1) }
/// Smooth stones: each is a squashed ball (centre, half width, half height, depth, how square).
func stones(_ cut: String) -> [(P2, P2, Float, Float)]? {
    switch cut { case "pebble": return [([50,54],[38,32],26,2.35)]
    case "stack": return [([50,79],[36,12.5],17,2.5),([48,56.5],[29,12],16,2.45),([52,35],[22,11],14,2.4),([49,17],[13,8],10,2.2)]
    case "cloud": return [([50,65],[40,20],20,2.7),([31,52],[19,18],19,2.15),([54,41],[24,23],25,2.1),([74,54],[17,16],18,2.1)]
    default: return nil } }
func height(_ cut: String, back: Bool) -> ([Float],[Float]) { var h = [Float](repeating: 0, count: N*N), m = h
    if let all = stones(cut) { for (c0, r0, d0, k) in all {
        // A ball that is wider than it is deep, seen from the side: narrower, and its surface leans.
        let co = cos(turn), si = sin(turn), wide = sqrt(r0.x*r0.x*co*co + d0*d0*si*si), c = P2(50+(c0.x-50)*co, c0.y), r = P2(wide, r0.y), d = r0.x*d0/wide, slope = (d0*d0-r0.x*r0.x)*si*co/wide
        for y in 0..<N { for x in 0..<N { let q = (P2((Float(x)+0.5)*scale,(Float(y)+0.5)*scale)-c)/r; let e = pow(abs(q.x),k)+pow(abs(q.y),k); if e < 1 { let z = d*pow(1-e,0.5)*(back ? -1 : 1) + slope*q.x - (c0.x-50)*si; if m[y*N+x] == 0 || (back ? z < h[y*N+x] : z > h[y*N+x]) { h[y*N+x] = z }; m[y*N+x] = 1 } } } }; return (h,m) }
    for (a,b,c) in solid(cut) { let A = P2(a.x,a.y), B = P2(b.x,b.y), C = P2(c.x,c.y), lo = simd_min(A,simd_min(B,C)), hi = simd_max(A,simd_max(B,C))
        for y in max(0,Int(lo.y/scale)-1)...min(N-1,Int(hi.y/scale)+1) { for x in max(0,Int(lo.x/scale)-1)...min(N-1,Int(hi.x/scale)+1) { if let w = inTri(P2((Float(x)+0.5)*scale,(Float(y)+0.5)*scale), A,B,C) { let z = w.x*a.z+w.y*b.z+w.z*c.z; if m[y*N+x] == 0 || (back ? z < h[y*N+x] : z > h[y*N+x]) { h[y*N+x] = z }; m[y*N+x] = 1 } } } }
    return (h,m) }
func faceY(_ cut: String) -> Float { cut == "brilliant" ? 0.02 : cut == "heart" ? 0.0 : cut == "pear" ? 0.14 : cut == "trillion" ? 0.16 : cut == "crystal" ? 0.2 : cut == "mountain" ? 0.34 : cut == "cat" ? 0.1 : 0.03 }
func sm(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = min(1,max(0,(x-a)/(b-a))); return t*t*(3-2*t) }
func coat(_ d: V) -> Float { // what the polished surface mirrors: a window up left, a strip right, a low bounce
    let q = P2(d.x,d.y)/max(0.25,d.z+1); let win = sm(0.30,0.20,abs(q.x+0.36))*sm(0.24,0.16,abs(q.y+0.44)); let strip = sm(0.09,0.05,abs(q.x-0.66))*sm(0.55,0.4,abs(q.y+0.05)); let low = sm(0.5,0.9,d.y)*0.16
    return win*1.0 + strip*0.55 + low + 0.10*sm(0.2,-0.9,d.y) }
func room(_ d: V) -> Float { // what metal mirrors: a pale ceiling over a dark horizon, a lit floor, a wall behind us with two soft strips of light, and lamps
    let up = -d.y, side = d.x, front = sm(0.72,0.985,d.z), streak = side*0.62 + up*0.78
    var v = up > 0 ? 0.20 + 0.52*sm(0.02,0.80,up) : 0.16 + 0.40*sm(0.04,0.95,-up)
    v += (0.56 + 0.20*(up*0.9 - side*0.7) - v)*front + 0.26*front*(sm(0.02,0.07,streak)*sm(0.24,0.17,streak) + 0.6*sm(0.27,0.30,streak)*sm(0.38,0.34,streak))
    return min(1, v + 0.60*sm(0.84,0.97,dot(d,normalize(V(-0.60,-0.60,0.52)))) + 0.34*sm(0.10,0.02,abs(side-0.66))*sm(-0.6,0.2,up)) }
func inside(_ d: V) -> Float { 0.34 + 0.55*sm(-0.5,0.95,d.y) + 0.75*sm(0.55,0.95,dot(d,normalize(V(0.45,0.55,-0.6)))) + 0.45*sm(0.6,0.95,dot(d,normalize(V(-0.6,-0.45,-0.6)))) }
struct Tri { var a: V, e1: V, e2: V, n: V }
@inline(__always) func hit(_ g: [Tri], _ o: V, _ d: V) -> (Float, Int)? {
    var best: Float = 1e9, id = -1
    for i in 0..<g.count { let t = g[i]; let p = cross(d, t.e2); let det = dot(t.e1, p); if abs(det) < 1e-9 { continue }
        let inv = 1/det, s = o - t.a, u = dot(s, p)*inv; if u < -1e-5 || u > 1.00001 { continue }
        let q = cross(s, t.e1), v = dot(d, q)*inv; if v < -1e-5 || u+v > 1.00001 { continue }
        let w = dot(t.e2, q)*inv; if w > 1e-4 && w < best { best = w; id = i } }
    return id < 0 ? nil : (best, id)
}
@inline(__always) func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { sm(a, b, x) }
// A photo studio: big soft light up left, a strip on the right, a floor that glows, dark between them.
func studio(_ d: V) -> Float {
    var l: Float = 0.20 + 0.25*smooth(-0.6, 0.9, d.y)
    l += 1.7 * smooth(0.60, 0.86, dot(d, normalize(V(-0.55, 0.72, 0.48))))
    l += 1.1 * smooth(0.80, 0.95, dot(d, normalize(V(0.92, 0.18, 0.35))))
    l += 0.9 * smooth(0.55, 0.95, dot(d, normalize(V(0.15, -0.85, 0.35))))
    l += 1.2 * smooth(0.88, 0.97, dot(d, normalize(V(0.35, 0.5, -0.8))))
    l += 0.8 * smooth(0.86, 0.97, dot(d, normalize(V(-0.7, -0.2, -0.7))))
    return l
}
func fresnel(_ c: Float, _ n1: Float, _ n2: Float) -> Float { let s2 = (n1/n2)*(n1/n2)*(1-c*c); if s2 > 1 { return 1 }; let t = sqrt(1-s2); let a = (n1*c-n2*t)/(n1*c+n2*t), b = (n1*t-n2*c)/(n1*t+n2*c); return (a*a+b*b)/2 }
let ior: Float = 1.55
func shade(_ g: [Tri], _ o: V, _ d: V) -> SIMD4<Float> {
    guard let (t, i) = hit(g, o, d) else { return .zero }
    var p = o + d*t, n = g[i].n; if dot(n, d) > 0 { n = -n }
    let f0 = fresnel(-dot(n, d), 1, ior)
    let r = reflect(d, n: n); let spec = f0 * max(0, studio(r) - 0.25) * 2.3
    var v = normalize(refract(d, n: n, eta: 1/ior)), light: Float = 0, way: Float = 0, w: Float = 1, len: Float = 0
    for _ in 0..<9 {
        p += v*1e-3
        guard let (t2, k) = hit(g, p, v) else { break }
        p += v*t2; len += t2
        var m = g[k].n; if dot(m, v) > 0 { m = -m }
        let f = fresnel(-dot(m, v), ior, 1)
        if f < 1 { let e = normalize(refract(v, n: m, eta: ior)); let q = w*(1-f)*exp(-len*0.16); light += q*studio(e); way += q*(0.5 + 0.5*dot(e, normalize(V(0.45, -0.75, 0.3)))) }
        w *= f; if w < 0.02 { break }
        v = reflect(v, n: m)
    }
    return SIMD4(light, way, spec, 1)
}
func mesh(_ cut: String) -> [Tri] { var o: [Tri] = []
    do { for (a,b,c) in solid(cut) { func p(_ v: V) -> V { V((v.x-50)/40, -(v.y-53)/40, v.z/40) }; let A = p(a), B = p(b), C = p(c); let n = cross(B-A,C-A); if length(n) > 1e-7 { o.append(Tri(a: A, e1: B-A, e2: C-A, n: normalize(n))) } } }
    return o }
func bake(_ cut: String) -> [UInt8] {
    let smooth = stones(cut) != nil, tris = smooth ? [] : mesh(cut)
    let px = Float(N)/100; let (h0,m0) = height(cut, back: false), (b0,_) = height(cut, back: true)
    // Rounded corners and edges, as a polished stone has; the rim rolls away from us.
    let soft = blur(m0, 1.5*px), mask = soft.map { sm(0.47,0.53,$0) }, rim = blur(m0, 1.5*px), h = blur(h0, 0.42*px), hb = blur(b0, 0.5*px), wide = blur(h0, 1.05*px); let H = (0..<N*N).map { h[$0] + 5*rim[$0] }
    var buf = [SIMD4<Float>](repeating: .zero, count: N*N)
    buf.withUnsafeMutableBufferPointer { o in nonisolated(unsafe) let o = o
        DispatchQueue.concurrentPerform(iterations: N) { y in for x in 0..<N { let i = y*N+x; guard mask[i] > 0 else { continue }
            func grad(_ f: [Float], _ x: Int, _ y: Int, _ e: Int = 1) -> P2 { let X0 = max(0,x-e), X1 = min(N-1,x+e), Y0 = max(0,y-e), Y1 = min(N-1,y+e); return P2((f[y*N+X1]-f[y*N+X0])/(Float(X1-X0)*scale), (f[Y1*N+x]-f[Y0*N+x])/(Float(Y1-Y0)*scale)) }
            let g = grad(H,x,y), n = normalize(V(-g.x,-g.y,1)), pos = P2((Float(x)+0.5)*scale-50,(Float(y)+0.5)*scale-53)/40
            let view = normalize(V(pos.x*0.22,pos.y*0.22,-1)) // y runs down; z towards us
            let cosv = max(0,-dot(n,view)), fres = 0.05 + 0.95*pow(1-cosv,5), r = reflect(view, n: n)
            let crease = max(0, h[i]-wide[i])*sm(0.0,1.0,m0[i]) // cut edges stand proud and catch the light
            let spec = coat(r)*(0.42+fres*1.5) + min(0.50, crease*1.7*(0.25+0.75*sm(0.9,-0.7,pos.x*0.5+pos.y)))
            if opaque { // a wider view than the camera's, so each flat face has light running over it
                var mirror: Float = 0; let wide = normalize(V(pos.x,pos.y,-1)), key = normalize(V(-0.48,-0.74,0.62)), lit = max(0,dot(n,key)*0.5+0.5)
                for k in 0..<16 { let a = Float(k)*2.39996, q = sqrt((Float(k)+0.5)/16)*0.06; mirror += room(reflect(wide, n: normalize(n+V(cos(a)*q,sin(a)*q,0))))/16 }
                mirror += max(0, 0.50-mirror)*0.75*(1-sm(0.34,0.72,length(pos*V(0.95,1.15,0).xy-P2(0,faceY(cut))))) // never dark behind the face
                let all = mirror*(0.86+0.14*lit) + min(0.30, crease*0.8) + 0.18*pow(1-cosv,3) + spec*0.22
                // Marble and agate: the light on their skin, from a lamp up left and from all round, and a soft gloss.
                let face = 0.30 + 0.52*pow(lit,1.6) + 0.14*(0.5-0.5*n.y) - 0.16*pow(1-cosv,2)
                var gloss: Float = 0
                for k in 0..<16 { let a = Float(k)*2.39996, q = sqrt((Float(k)+0.5)/16)*0.11; gloss += coat(reflect(view, n: normalize(n+V(cos(a)*q,sin(a)*q,0))))/16 }
                let polish = (gloss*(0.45+fres) + min(0.30, crease))*(1-0.7*pow(1-cosv,1.5)) // the rim keeps its own colour, or white stone is lost on a white page
                o[i] = SIMD4(all < 0.6 ? all : 1-0.4*exp((0.6-all)/0.4), min(1,max(0,face)), min(1,polish), 1)*mask[i]; continue } // the brightest keep their shape
            var through: Float = 0; var way: Float = 0
            for k in 0..<12 { let a = Float(k)*2.39996, q = sqrt((Float(k)+0.5)/12)*0.045, nn = normalize(n+V(cos(a)*q,sin(a)*q,0)) // a little cloudy
                let t = normalize(refract(view, n: nn, eta: 1/1.45)); var p = V(Float(x)*scale,Float(y)*scale,H[i])
                for _ in 0..<5 { let X = min(N-1,max(0,Int(p.x/scale))), Y = min(N-1,max(0,Int(p.y/scale))); let dz = p.z-hb[Y*N+X]; p += t*(dz/max(0.2,-t.z))*0.8 }
                let X = min(N-1,max(0,Int(p.x/scale))), Y = min(N-1,max(0,Int(p.y/scale))), gb = grad(hb,X,Y,2), nb = normalize(V(gb.x,gb.y,-1)); let rr = reflect(t, n: nb)
                through += inside(V(rr.x,rr.y,abs(rr.z)*0.3-0.6)) ; way += 0.5+0.5*dot(normalize(V(rr.x,rr.y,0.35)),normalize(V(0.5,0.8,0.1))) }
            through /= 12; way /= 12
            let key = normalize(V(-0.48,-0.74,0.62)), lit = max(0,dot(n,key)*0.5+0.5), glow = sm(-0.9,1.1,dot(pos,normalize(V(0.45,0.8,0)).xy))
            let eye = V(pos.x*0.35,-pos.y*0.35,9), ray = normalize(V(pos.x,-pos.y,0)-eye), cut3 = shade(tris, eye, ray), clear = 1-exp(-cut3.x*1.15), lean = cut3.x > 0.01 ? cut3.y/(cut3.x/0.6) : 0.5
            let calm = sm(0.36,0.70,length(pos*V(0.95,1.15,0).xy-P2(0,faceY(cut)))) // quiet behind the face
            let body = 0.12 + 0.50*pow(lit,2.2) + 0.16*(through-0.30) + 0.24*glow + (smooth ? 0.10*through + 0.16*pow(1-cosv,2) : (clear-0.46)*(0.10+0.44*calm))
            o[i] = SIMD4(min(1,max(0,body*0.80)), min(1,max(0,way*0.4+lean*0.6)), min(1,spec), 1)*mask[i] } } }
    var res = [UInt8](repeating: 0, count: out*out*4)
    for y in 0..<out { for x in 0..<out { var s = SIMD4<Float>.zero; for j in 0..<ss { for i in 0..<ss { s += buf[(y*ss+j)*N+x*ss+i] } }; let a = s.w; guard a > 0 else { continue }; let q = (y*out+x)*4
        for k in 0..<3 { res[q+k] = UInt8(min(255,max(0,s[k]/a*255))) }; res[q+3] = UInt8(min(255,a/Float(ss*ss)*255)) } }
    return res }
extension SIMD3 { var xy: SIMD2<Scalar> { [x,y] } }
// The last bits only cost space: nobody can see them.
let keep: [UInt8] = [0xFE, opaque ? 0xFE : 0xF8, 0xFC, 0xFF]
let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let named = CommandLine.arguments.dropFirst(2).filter { !$0.hasPrefix("--") }
let chosen = !named.isEmpty ? Array(named)
    : ["brilliant", "round", "cushion", "emerald", "oval", "heart", "hexagon", "pear", "trillion", "star", "crystal", "pebble", "stack", "cat", "cloud", "flower", "mountain", "shield"]
for cut in chosen where turning {
    let turns = stride(from: -32, through: 32, by: 4).map { Float($0) }, wide = out*turns.count
    var sheet = [UInt8](repeating: 0, count: wide*out*4)
    for (i, degrees) in turns.enumerated() { turn = degrees * .pi / 180; let baked = bake(cut)
        for k in 0..<4 { for y in 0..<out { for x in 0..<out { sheet[(k*out+y)*wide + i*out + x] = baked[(y*out+x)*4+k] } } } }
    let image = CGImage(width: wide, height: out*4, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: wide, space: CGColorSpace(name: CGColorSpace.genericGrayGamma2_2)!, bitmapInfo: [], provider: CGDataProvider(data: Data(sheet) as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    let file = CGImageDestinationCreateWithURL(folder.appendingPathComponent("\(cut)\(kind)-turn.heic") as CFURL, UTType.heic.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(file, image, [kCGImageDestinationLossyCompressionQuality: 0.6] as CFDictionary)
    guard CGImageDestinationFinalize(file) else { fatalError("\(cut) was not written") }
}
for cut in chosen where !turning {
    let baked = bake(cut), planes = Data((0..<4).flatMap { k in stride(from: k, to: baked.count, by: 4).map { baked[$0] & keep[k] } })
    try (planes as NSData).compressed(using: .zlib).write(to: folder.appendingPathComponent("\(cut)\(kind).gem"))
}
