import Cocoa
import WebKit

private let loginURL = "https://user.mihoyo.com/#/login/captcha"
private let allowedCookieDomains = ["miyoushe.com", "mihoyo.com"]

private struct CookieRecord {
    let name: String
    let value: String
    let domain: String
    let path: String
    let secure: Bool
    let httpOnly: Bool
}

final class LoginController: NSObject, NSApplicationDelegate, WKUIDelegate,
    WKNavigationDelegate, NSWindowDelegate
{
    private var window: NSWindow!
    private var webView: WKWebView!
    private weak var popupWebView: WKWebView?
    private var finished = false
    private var loaded = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.customUserAgent =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
            "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"

        let root = NSView()
        let bar = NSStackView()
        bar.orientation = .horizontal
        bar.alignment = .centerY
        bar.spacing = 12
        bar.edgeInsets = NSEdgeInsets(top: 10, left: 14, bottom: 10, right: 14)

        let hint = NSTextField(
            labelWithString: "登录米哈游通行证后，点右侧按钮读取登录凭证"
        )
        hint.font = NSFont.systemFont(ofSize: 12)
        hint.textColor = .secondaryLabelColor
        hint.setContentHuggingPriority(.defaultLow, for: .horizontal)
        hint.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let spacer = NSView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

        let button = NSButton(
            title: "完成，读取 Cookie",
            target: self,
            action: #selector(finish)
        )
        button.bezelStyle = .rounded
        button.keyEquivalent = "\r"
        button.setContentHuggingPriority(.required, for: .horizontal)

        bar.addArrangedSubview(hint)
        bar.addArrangedSubview(spacer)
        bar.addArrangedSubview(button)

        webView.translatesAutoresizingMaskIntoConstraints = false
        bar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(webView)
        root.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            bar.heightAnchor.constraint(equalToConstant: 54),
            webView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            webView.topAnchor.constraint(equalTo: root.topAnchor),
            webView.bottomAnchor.constraint(equalTo: bar.topAnchor),
        ])

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1040, height: 760),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "登录米哈游通行证 · Yaaglm"
        window.minSize = NSSize(width: 760, height: 560)
        window.contentView = root
        window.delegate = self
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        prepareAndLoad()
    }

    private func prepareAndLoad() {
        let store = webView.configuration.websiteDataStore
        HTTPCookieStorage.shared.removeCookies(since: .distantPast)
        store.removeData(
            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
            modifiedSince: .distantPast
        ) { [weak self] in
            DispatchQueue.main.async {
                self?.loadLoginPage()
            }
        }
        // WebKit can occasionally skip the removal callback when its network
        // process is starting. The guard in loadLoginPage makes this safe.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            self?.loadLoginPage()
        }
    }

    private func loadLoginPage() {
        guard !loaded else { return }
        loaded = true
        webView.load(URLRequest(url: URL(string: loginURL)!))
    }

    @objc private func finish() {
        guard !finished else { return }
        finished = true
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies {
            [weak self] cookies in
            guard let self else { return }
            let records = cookies
                .filter { cookie in
                    allowedCookieDomains.contains { cookie.domain.hasSuffix($0) }
                }
                .sorted { left, right in
                    left.domain.count > right.domain.count
                }
                .compactMap { cookie -> CookieRecord? in
                    guard !cookie.name.isEmpty, !cookie.value.isEmpty else {
                        return nil
                    }
                    return CookieRecord(
                        name: cookie.name,
                        value: cookie.value,
                        domain: cookie.domain,
                        path: cookie.path,
                        secure: cookie.isSecure,
                        httpOnly: cookie.isHTTPOnly
                    )
                }

            var seen = Set<String>()
            let unique = records.filter { record in
                guard !seen.contains(record.name) else { return false }
                seen.insert(record.name)
                return true
            }

            guard !unique.isEmpty else {
                self.emit([
                    "error": "no-cookies",
                    "message": "登录窗口没有读取到米游社 Cookie",
                ])
                DispatchQueue.main.async { NSApp.terminate(nil) }
                return
            }

            self.emit([
                "cookies": unique.map { record in
                    [
                        "name": record.name,
                        "value": record.value,
                        "domain": record.domain,
                        "path": record.path,
                        "secure": record.secure,
                        "httpOnly": record.httpOnly,
                    ] as [String: Any]
                },
                "cookieNames": unique.map(\.name),
            ])
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    private func emit(_ object: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8)
        else { return }
        var ascii = Data()
        for unit in text.utf16 {
            if unit < 128 {
                ascii.append(UInt8(unit))
            } else {
                ascii.append(contentsOf: String(format: "\\u%04X", unit).utf8)
            }
        }
        ascii.append(10)
        FileHandle.standardOutput.write(ascii)
        FileHandle.standardOutput.synchronizeFile()
    }

    func windowWillClose(_ notification: Notification) {
        guard !finished else { return }
        finished = true
        emit(["error": "cancelled", "message": "登录窗口已关闭"])
        NSApp.terminate(nil)
    }

    func applicationShouldTerminateAfterLastWindowClosed(
        _ sender: NSApplication
    ) -> Bool {
        true
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        let popup = WKWebView(frame: webView.bounds, configuration: configuration)
        popup.uiDelegate = self
        popup.navigationDelegate = self
        popup.customUserAgent = webView.customUserAgent
        popup.autoresizingMask = [.width, .height]
        webView.addSubview(popup)
        popupWebView = popup
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        guard webView === popupWebView else { return }
        webView.removeFromSuperview()
        popupWebView = nil
    }
}

let app = NSApplication.shared
let controller = LoginController()
app.delegate = controller
app.setActivationPolicy(.regular)
app.run()
