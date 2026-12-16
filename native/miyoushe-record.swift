import Cocoa
import Foundation
import Security
import WebKit

// A tiny native companion for the Game Assistant. It exists for two reasons:
//
//  * `--http <request.json>` performs one HTTP request through URLSession, so
//    the record APIs see Apple's TLS/HTTP stack instead of a curl subprocess.
//    The launcher keeps building the DS, Cookie and device headers itself; this
//    helper is a transport, nothing else.
//  * `--captcha <gt> <challenge>` shows the Geetest widget in a WKWebView whose
//    user agent matches the one the record requests use, and prints the
//    validate payload as JSON. Geetest binds its proof to the browser context,
//    so it cannot be solved in the launcher's Neutralino page.

private let bbsUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) miHoYoBBS/2.95.1"

private struct HttpSpec: Decodable {
    let method: String
    let url: String
    let headers: [String: String]
    let body: String?
}

private func fail(_ message: String, code: Int32) -> Int32 {
    // Neutralino serialises child stderr chunks as JSON; keep them ASCII so a
    // multibyte character split across pipe reads can never crash the launcher.
    let ascii = message.unicodeScalars.map { scalar -> String in
        scalar.isASCII ? String(scalar) : "?"
    }.joined()
    FileHandle.standardError.write(Data((ascii + "\n").utf8))
    return code
}

private func runHttp(input: String, base64Output: Bool) -> Int32 {
    let data: Data
    if input == "-" {
        // The launcher pipes the request over stdin so no Cookie-bearing
        // payload ever lands on disk.
        data = FileHandle.standardInput.readDataToEndOfFile()
    } else {
        guard let fileData = FileManager.default.contents(atPath: input) else {
            return fail("bad request file", code: 2)
        }
        data = fileData
    }
    guard let spec = try? JSONDecoder().decode(HttpSpec.self, from: data),
          let url = URL(string: spec.url)
    else {
        return fail("bad request", code: 2)
    }

    var request = URLRequest(url: url, timeoutInterval: 25)
    request.httpMethod = spec.method
    for (key, value) in spec.headers {
        request.setValue(value, forHTTPHeaderField: key)
    }
    if let body = spec.body {
        request.httpBody = Data(body.utf8)
    }

    let semaphore = DispatchSemaphore(value: 0)
    var payload = Data()
    var failure: Error?
    URLSession.shared.dataTask(with: request) { data, _, error in
        payload = data ?? Data()
        failure = error
        semaphore.signal()
    }.resume()

    if semaphore.wait(timeout: .now() + 30) == .timedOut {
        return fail("timeout", code: 4)
    }
    if let failure {
        return fail("\(failure)", code: 3)
    }
    if base64Output {
        // Neutralino's spawned-process stdout events crash on a multibyte
        // UTF-8 character split across chunks, so hand back ASCII base64.
        FileHandle.standardOutput.write(Data(payload.base64EncodedString().utf8))
    } else {
        FileHandle.standardOutput.write(payload)
    }
    return 0
}

// MARK: - Keychain helpers
//
// Credentials only travel over stdin/stdout, never as process arguments.
// These use the legacy file keychain with the helper's own code identity as
// the ACL. Once releases carry a Developer ID signature and a
// keychain-access-group entitlement this should switch to
// kSecUseDataProtectionKeychain (see TN3137); ad-hoc builds cannot use it.

private let keychainNotFound: Int32 = 44

private func keychainBaseQuery(service: String, account: String) -> [String: Any] {
    [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: account,
    ]
}

private func keychainGet(service: String, account: String) -> Int32 {
    var query = keychainBaseQuery(service: service, account: account)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecSuccess, let data = item as? Data {
        FileHandle.standardOutput.write(data)
        return 0
    }
    if status == errSecItemNotFound {
        return keychainNotFound
    }
    return fail("keychain get failed (\(status))", code: 3)
}

private func keychainSet(service: String, account: String) -> Int32 {
    let secret = FileHandle.standardInput.readDataToEndOfFile()
    guard !secret.isEmpty else {
        return fail("empty secret", code: 2)
    }
    let query = keychainBaseQuery(service: service, account: account)
    let update: [String: Any] = [kSecValueData as String: secret]
    let updateStatus = SecItemUpdate(query as CFDictionary, update as CFDictionary)
    if updateStatus == errSecSuccess {
        return 0
    }
    if updateStatus == errSecItemNotFound {
        var add = query
        add[kSecValueData as String] = secret
        let addStatus = SecItemAdd(add as CFDictionary, nil)
        if addStatus == errSecSuccess {
            return 0
        }
        return fail("keychain add failed (\(addStatus))", code: 3)
    }
    return fail("keychain update failed (\(updateStatus))", code: 3)
}

private func keychainDelete(service: String, account: String) -> Int32 {
    let status = SecItemDelete(keychainBaseQuery(service: service, account: account) as CFDictionary)
    if status == errSecSuccess || status == errSecItemNotFound {
        return 0
    }
    return fail("keychain delete failed (\(status))", code: 3)
}

private func escapeJavaScript(_ value: String) -> String {
    value
        .replacingOccurrences(of: "\\", with: "\\\\")
        .replacingOccurrences(of: "\"", with: "\\\"")
        .replacingOccurrences(of: "\n", with: "\\n")
}

private func captchaHTML(gt: String, challenge: String) -> String {
    let safeGT = escapeJavaScript(gt)
    let safeChallenge = escapeJavaScript(challenge)
    return """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        html, body {
          width: 100%; height: 100%; margin: 0;
          background: #202426; color: #f2f4f5;
          font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
        }
        body { display: flex; align-items: center; justify-content: center; }
        #geetest-div {
          min-width: 320px; min-height: 260px;
          display: flex; align-items: center; justify-content: center;
          text-align: center; color: rgba(242, 244, 245, 0.82);
        }
      </style>
    </head>
    <body>
      <div id="geetest-div">正在加载安全验证...</div>
      <script src="https://static.geetest.com/static/js/gt.0.5.2.js"></script>
      <script>
        window.addEventListener('error', function () {
          var box = document.getElementById('geetest-div');
          if (box) { box.textContent = '安全验证组件加载失败，请关闭后重试'; }
        });
        initGeetest({
          protocol: "https://",
          gt: "\(safeGT)",
          challenge: "\(safeChallenge)",
          new_captcha: true,
          product: "bind",
          api_server: "api.geetest.com"
        }, function (captchaObj) {
          var box = document.getElementById('geetest-div');
          if (box) { box.textContent = ''; captchaObj.appendTo(box); }
          captchaObj.onReady(function () { captchaObj.verify(); });
          captchaObj.onSuccess(function () {
            var result = captchaObj.getValidate();
            window.webkit.messageHandlers.geetest.postMessage(result || {});
          });
          captchaObj.onError(function () {
            window.webkit.messageHandlers.geetest.postMessage({ error: 'geetest' });
          });
        });
      </script>
    </body>
    </html>
    """
}

private final class CaptchaController: NSObject, NSApplicationDelegate, WKScriptMessageHandler,
    NSWindowDelegate
{
    private let gt: String
    private let challenge: String
    private var window: NSWindow!
    private var finished = false

    init(gt: String, challenge: String) {
        self.gt = gt
        self.challenge = challenge
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(self, name: "geetest")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.customUserAgent = bbsUserAgent

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 460, height: 360),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        window.title = "安全验证"
        window.delegate = self
        window.contentView = webView
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        webView.loadHTMLString(
            captchaHTML(gt: gt, challenge: challenge),
            baseURL: URL(string: "https://static.geetest.com")
        )

        DispatchQueue.main.asyncAfter(deadline: .now() + 240) { [weak self] in
            self?.finish(["error": "timeout"])
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else {
            finish(["error": "bad-message"])
            return
        }
        if body["error"] != nil {
            finish(["error": "geetest"])
            return
        }
        finish(body)
    }

    func windowWillClose(_ notification: Notification) {
        finish(["error": "cancelled"])
    }

    private func finish(_ payload: [String: Any]) {
        if finished { return }
        finished = true
        if let data = try? JSONSerialization.data(withJSONObject: payload),
           let text = String(data: data, encoding: .utf8)
        {
            FileHandle.standardOutput.write(Data(text.utf8))
        }
        NSApp.terminate(nil)
        exit(payload["error"] == nil ? 0 : 5)
    }
}

let arguments = CommandLine.arguments

if arguments.count >= 2, arguments[1] == "--http" || arguments[1] == "--http-b64" {
    let target = arguments.count >= 3 ? arguments[2] : "-"
    exit(runHttp(input: target, base64Output: arguments[1] == "--http-b64"))
}

if arguments.count >= 4, arguments[1] == "--keychain-get" {
    exit(keychainGet(service: arguments[2], account: arguments[3]))
}

if arguments.count >= 4, arguments[1] == "--keychain-set" {
    exit(keychainSet(service: arguments[2], account: arguments[3]))
}

if arguments.count >= 4, arguments[1] == "--keychain-delete" {
    exit(keychainDelete(service: arguments[2], account: arguments[3]))
}

if arguments.count >= 4, arguments[1] == "--captcha" {
    let application = NSApplication.shared
    let controller = CaptchaController(gt: arguments[2], challenge: arguments[3])
    application.delegate = controller
    application.setActivationPolicy(.accessory)
    application.run()
    exit(0)
}

exit(fail("usage: yaaglm-record --http [-] | --http-b64 [-] | --keychain-get <service> <account> | --keychain-set <service> <account> | --keychain-delete <service> <account> | --captcha <gt> <challenge>", code: 1))
