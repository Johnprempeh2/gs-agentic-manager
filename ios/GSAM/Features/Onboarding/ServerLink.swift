import CoreImage.CIFilterBuiltins
import SwiftUI

/// A server's address as a link or QR code, so nobody has to type it. It
/// carries no sign-in, and opening one only fills in the address.
enum ServerLink {
    static func url(for server: URL) -> URL? {
        var parts = URLComponents()
        parts.scheme = "gsam"
        parts.host = "connect"
        parts.queryItems = [URLQueryItem(name: "server", value: server.absoluteString)]
        return parts.url
    }

    /// The address in `gsam://connect?server=…`, or nil when it is not an
    /// https server. Only the host and port are kept: `https://yours@other`
    /// must not read as "yours".
    static func address(in link: URL) -> String? {
        guard link.host()?.lowercased() == "connect",
              let text = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "server" })?.value,
              case let .success(server) = SessionStore.serverURL(from: text), let host = server.host() else { return nil }
        return "https://\(host)" + (server.port.map { ":\($0)" } ?? "")
    }

    static func code(for link: URL) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(link.absoluteString.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: image)
    }
}

/// A link as a code for another device's camera.
struct ScanCode: View {
    let link: URL
    let label: String

    var body: some View {
        if let code = ServerLink.code(for: link) {
            // Dark on white in every theme, with a margin: cameras need it.
            Image(uiImage: code)
                .interpolation(.none).resizable().scaledToFit()
                .padding(GS.Space.l)
                .background(.white, in: RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
                .frame(maxWidth: 260)
                .frame(maxWidth: .infinity)
                .padding(.vertical, GS.Space.m)
                .accessibilityLabel(label)
        }
    }
}

/// Settings, "Another device": a code the other device's camera reads.
struct AnotherDeviceView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let server = context.client?.baseURL, let link = ServerLink.url(for: server), let address = ServerLink.address(in: link) {
                SettingsSection {
                    ScanCode(link: link, label: "QR code with your GSAM address")
                } header: {
                    Text("Scan with the other device")
                } footer: {
                    Text("Install GSAM on it first, then point its Camera app at the code. It fills in the address. They still sign in with their own login.")
                }
                SettingsSection("Or send the address") {
                    Text(address).font(GS.font(.subheadline, .medium)).textSelection(.enabled)
                    ShareLink(item: address) { Label("Send the address", systemImage: "square.and.arrow.up") }
                }
            }
        }
        .settingsPage("Another device")
    }
}
