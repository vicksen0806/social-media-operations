import WebKit
import ImageIO

@MainActor enum StockSnapshot {
    struct Details: Decodable {
        struct Legacy: Decodable {
            let index, width, height: Int
            let url: String
        }
        let urls: [String]
        let legacy: [Legacy]
    }
    static func verifyLegacy(_ legacy:[Details.Legacy], _ urls:[String], _ resources:[[String:Any]]) throws {
        for image in legacy {
            guard urls.indices.contains(image.index), urls[image.index] == image.url,
                  image.url.range(of: #"^https://(?:cbu[0-9]{2}\.alicdn\.com/img/ibank|img\.alicdn\.com/imgextra)/"#, options:.regularExpression) != nil,
                  image.width > 1, image.height > 1,
                  let bytes = resources.first(where:{ ($0["WebResourceURL"] as? String) == image.url })?["WebResourceData"] as? Data,
                  let source = CGImageSourceCreateWithData(bytes as CFData,nil),
                  CGImageSourceGetStatus(source) == .statusComplete,
                  let decoded = CGImageSourceCreateImageAtIndex(source,0,nil),
                  decoded.width == image.width, decoded.height == image.height else {
                throw DistributionError.message("原图核对失败，详情图第 \(image.index + 1) 张内容或尺寸不符")
            }
        }
    }
    static func save(_ html: String,_ link:String,_ id:String,_ token:String,_ urls:[String],_ legacy:[Details.Legacy],_ prices:Data? = nil) async throws -> URL {
        guard let url = URL(string:link), Stock.offer(link) == id else { throw DistributionError.message("商品链接无效") }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame:CGRect(x:0,y:0,width:1440,height:1024),configuration:config)
        view.load(Data(html.utf8),mimeType:"text/html",characterEncodingName:"utf-8",baseURL:url)
        for _ in 0..<360 {
            try await Task.sleep(nanoseconds:250_000_000)
            if !view.isLoading { break }
        }
        guard !view.isLoading else {
            view.stopLoading()
            throw DistributionError.message("商品页资源加载超时")
        }
        let bytes: Data = try await withCheckedThrowingContinuation { continuation in
            view.createWebArchiveData { result in continuation.resume(with:result) }
        }
        guard var plist = try PropertyListSerialization.propertyList(from:bytes,format:nil) as? [String:Any],
              var main = plist["WebMainResource"] as? [String:Any],
              let resources = plist["WebSubresources"] as? [[String:Any]],
              resources.contains(where:{ ($0["WebResourceMIMEType"] as? String)?.hasPrefix("image/") == true }) else {
            throw DistributionError.message("WebKit 未归档商品图片，请检查网络")
        }
        let saved = Set(resources.compactMap { item -> String? in
            guard let mime = item["WebResourceMIMEType"] as? String, mime.hasPrefix("image/"),
                  let bytes = item["WebResourceData"] as? Data, !bytes.isEmpty else { return nil }
            return item["WebResourceURL"] as? String
        })
        let missing = Set(urls).subtracting(saved)
        guard missing.isEmpty else { throw DistributionError.message("归档缺少 \(missing.count) 张详情图，请重试。") }
        try verifyLegacy(legacy,urls,resources)
        // load(data:) may give the main document an internal URL. Keep its verified Safari source.
        main["WebResourceURL"] = link
        plist["WebMainResource"] = main
        if let prices { plist["StudioSupply"] = prices }
        let archive = try PropertyListSerialization.data(fromPropertyList:plist,format:.binary,options:0)
        let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
            .appendingPathComponent("1688-" + id + "-" + token.prefix(8) + ".webarchive")
        try archive.write(to:file,options:.withoutOverwriting)
        guard Stock.valid(file,id) else { throw DistributionError.message("归档校验未通过") }
        return file
    }
}
