import Cocoa
import CryptoKit
import WebKit

private let loginURL = "https://user.mihoyo.com/login-platform/index.html?token_type=1&app_id=bll8iq97cem8#/login/captcha"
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
    private var capturedCookies: [String: String] = [:]
    private let logPath = "/tmp/yaaglm-cookie-login.log"
    private var collectingRoles = false
    private var rolePollCount = 0
    private var rolesJSON: String?
    private var pageFetchSent = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "yaaglm")
        configuration.userContentController.addUserScript(
            WKUserScript(
                source: LoginController.roleHookScript,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: false
            )
        )
        configuration.websiteDataStore = .default()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.customUserAgent =
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) " +
            "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 " +
            "Mobile/15E148 Safari/604.1"
        log("launched")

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
        var request = URLRequest(
            url: URL(string: loginURL)!,
            cachePolicy: .reloadIgnoringLocalAndRemoteCacheData,
            timeoutInterval: 20
        )
        request.setValue(
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8",
            forHTTPHeaderField: "Accept"
        )
        request.setValue(
            "zh-CN,zh;q=0.9,en;q=0.8",
            forHTTPHeaderField: "Accept-Language"
        )
        request.setValue("gzip, deflate, br", forHTTPHeaderField: "Accept-Encoding")
        webView.load(request)
        log("load \(loginURL)")
        startCookiePolling()
    }

    private func startCookiePolling() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, !self.finished else { return }
            let store = self.webView.configuration.websiteDataStore
            store.httpCookieStore.getAllCookies { [weak self] cookies in
                guard let self, !self.finished else { return }
                let names = Set(cookies.map(\.name))
                if names.contains("login_ticket")
                    || names.contains("stoken")
                    || names.contains("ltoken_v2")
                    || names.contains("ltoken") {
                    self.log("auto detected \(names.sorted())")
                    self.finish()
                    return
                }
                self.startCookiePolling()
            }
        }
    }

    @objc private func finish() {
        guard !finished else { return }
        finished = true
        log("finish clicked")
        startRoleCollection()
    }

    /// After the passport login we open the official game-record page. That
    /// page authenticates with the same cookies and asks the very same
    /// `getUserGameRolesByCookie` endpoint the browser uses, so we hook its
    /// response instead of guessing header combinations ourselves.
    private func startRoleCollection() {
        collectingRoles = true
        rolePollCount = 0
        pageFetchSent = false
        let url = "https://webstatic.mihoyo.com/app/community-game-records/index.html"
        log("load record page " + url)
        webView.load(URLRequest(url: URL(string: url)!))
    }

    private func pollRoles() {
        guard collectingRoles else { return }
        webView.evaluateJavaScript("window.__YAAGLM_ROLES || null") {
            [weak self] result, _ in
            guard let self, self.collectingRoles else { return }
            if let text = result as? String, !text.isEmpty {
                self.log("roles captured from page")
                self.finishRoleCollection(text)
                return
            }
            self.rolePollCount += 1
            if self.rolePollCount >= 12, !self.pageFetchSent {
                self.pageFetchSent = true
                self.requestRolesByFetch()
                return
            }
            if self.rolePollCount >= 30 {
                self.finishRoleCollection(nil)
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                self.pollRoles()
            }
        }
    }

    private func requestRolesByFetch() {
        let ds = LoginController.dsHeader()
        let script = """
        (async () => {
          try {
            const res = await fetch('https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie', {
              credentials: 'include',
              headers: {
                'ds': '\(ds)',
                'x-rpc-app_version': '2.11.1',
                'x-rpc-client_type': '5'
              }
            });
            const text = await res.text();
            webkit.messageHandlers.yaaglm.postMessage(text);
          } catch (error) {
            webkit.messageHandlers.yaaglm.postMessage(JSON.stringify({ error: String(error) }));
          }
        })();
        """
        log("request roles by fetch")
        webView.evaluateJavaScript(script) { [weak self] _, error in
            if let error = error {
                self?.log("fetch script error " + error.localizedDescription)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self, self.collectingRoles else { return }
            self.finishRoleCollection(self.rolesJSON)
        }
    }

    private func finishRoleCollection(_ json: String?) {
        guard collectingRoles else { return }
        collectingRoles = false
        rolesJSON = json
        log("roles result \(json?.count ?? 0) bytes")
        readCookies(attempt: 0)
    }

    private static func dsHeader() -> String {
        let salt = "xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs"
        let timestamp = Int(Date().timeIntervalSince1970)
        let nonce = Int.random(in: 100001...200000)
        let raw = "salt=\(salt)&t=\(timestamp)&r=\(nonce)&b=&q="
        let digest = Insecure.MD5.hash(data: Data(raw.utf8))
            .map { String(format: "%02x", $0) }
            .joined()
        return "\(timestamp),\(nonce),\(digest)"
    }

    private func readCookies(attempt: Int) {
        let store = webView.configuration.websiteDataStore
        store.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self else { return }
            var values: [String: String] = [:]
            let sorted = cookies.sorted { left, right in
                left.domain.count > right.domain.count
            }
            for cookie in sorted {
                guard !cookie.name.isEmpty, !cookie.value.isEmpty else { continue }
                guard allowedCookieDomains.contains(where: {
                    cookie.domain.hasSuffix($0)
                }) else { continue }
                if values[cookie.name] == nil {
                    values[cookie.name] = cookie.value
                }
            }
            for (name, value) in self.capturedCookies where values[name] == nil {
                values[name] = value
            }

            self.webView.evaluateJavaScript("document.cookie") {
                [weak self] result, _ in
                guard let self else { return }
                if let text = result as? String {
                    for part in text.split(separator: ";") {
                        let item = String(part).trimmingCharacters(
                            in: .whitespaces
                        )
                        guard let separator = item.firstIndex(of: "=") else {
                            continue
                        }
                        let name = String(item[..<separator])
                        let value = String(item[item.index(after: separator)...])
                        if !name.isEmpty, !value.isEmpty, values[name] == nil {
                            values[name] = value
                        }
                    }
                }

                let authNames = [
                    "login_ticket", "stoken", "stuid",
                    "ltoken", "ltoken_v2", "cookie_token", "cookie_token_v2",
                ]
                let hasAuth = authNames.contains { values[$0] != nil }
                if !hasAuth, attempt < 8 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                        self.readCookies(attempt: attempt + 1)
                    }
                    return
                }
                self.emitCookies(values)
            }
        }
    }

    private func emitCookies(_ values: [String: String]) {
        let names = values.keys.sorted()
        log("finish cookie names \(names)")
        guard !names.isEmpty else {
            emit([
                "error": "no-cookies",
                "message": "登录窗口没有读取到米游社 Cookie",
                "logPath": logPath,
            ])
            DispatchQueue.main.async { NSApp.terminate(nil) }
            return
        }

        var payload: [String: Any] = [
            "cookies": names.map { name in
                ["name": name, "value": values[name] ?? ""] as [String: Any]
            },
            "cookieNames": names,
            "logPath": logPath,
        ]
        if let rolesJSON = rolesJSON,
           let data = rolesJSON.data(using: .utf8),
           let object = try? JSONSerialization.jsonObject(with: data)
        {
            payload["rolesPayload"] = object
        }
        emit(payload)
        DispatchQueue.main.async { NSApp.terminate(nil) }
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

    private func log(_ message: String) {
        let line = "\(Date()) \(message)\n"
        guard let data = line.data(using: .utf8) else { return }
        let url = URL(fileURLWithPath: logPath)
        if !FileManager.default.fileExists(atPath: logPath) {
            try? data.write(to: url, options: .atomic)
            return
        }
        guard let handle = try? FileHandle(forWritingTo: url) else { return }
        handle.seekToEndOfFile()
        handle.write(data)
        handle.closeFile()
    }

    private func captureCookies(from response: URLResponse) {
        guard let http = response as? HTTPURLResponse,
              let url = response.url
        else { return }
        var fields: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            if let key = key as? String, let value = value as? String {
                fields[key] = value
            }
        }
        for cookie in HTTPCookie.cookies(
            withResponseHeaderFields: fields,
            for: url
        ) {
            guard allowedCookieDomains.contains(where: {
                cookie.domain.hasSuffix($0)
            }) else { continue }
            capturedCookies[cookie.name] = cookie.value
        }
    }

    func webView(
        _ webView: WKWebView,
        didReceive response: URLResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        captureCookies(from: response)
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        log("didFinish " + (webView.url?.absoluteString ?? ""))
        if collectingRoles, !pageFetchSent {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                self?.pollRoles()
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        log("didFailProvisional \(error.localizedDescription)")
    }

    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!,
        withError error: Error
    ) {
        log("didFail \(error.localizedDescription)")
    }

    func windowWillClose(_ notification: Notification) {
        if collectingRoles {
            finishRoleCollection(rolesJSON)
            return
        }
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

extension LoginController: WKScriptMessageHandler {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        if let text = message.body as? String {
            log("page roles message " + String(text.prefix(120)))
            if rolesJSON == nil, text.contains("game_role_id") {
                rolesJSON = text
            }
        }
        if collectingRoles, rolesJSON == nil, pageFetchSent {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self, self.collectingRoles else { return }
                self.finishRoleCollection(self.rolesJSON)
            }
        }
    }
}

extension LoginController {
    static let roleHookScript = """
    (function () {
      if (window.__YAAGLM_HOOKED) { return; }
      window.__YAAGLM_HOOKED = true;
      window.__YAAGLM_ROLES = null;
      function keep(url, text) {
        if (!url || url.indexOf('GameRoles') === -1) { return; }
        try {
          var json = JSON.parse(text);
          if (json && json.data && json.data.list) {
            window.__YAAGLM_ROLES = JSON.stringify(json.data.list);
          }
        } catch (error) {}
      }
      var originalFetch = window.fetch;
      if (originalFetch) {
        window.fetch = function () {
          return originalFetch.apply(this, arguments).then(function (response) {
            try {
              response.clone().text().then(function (text) {
                keep(response.url, text);
              });
            } catch (error) {}
            return response;
          });
        };
      }
      var originalOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url) {
        this.addEventListener('load', function () {
          try { keep(url, this.responseText); } catch (error) {}
        });
        return originalOpen.apply(this, arguments);
      };
    })();
    """
}

let app = NSApplication.shared
let controller = LoginController()
app.delegate = controller
app.setActivationPolicy(.regular)
app.run()
