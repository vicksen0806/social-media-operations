import WebKit

@MainActor enum StockSnapshot {
    static func save(_ html: String,_ link:String,_ id:String,_ token:String,_ urls:[String]) async throws -> URL {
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
        // load(data:) may give the main document an internal URL. Keep its verified Safari source.
        main["WebResourceURL"] = link
        plist["WebMainResource"] = main
        let archive = try PropertyListSerialization.data(fromPropertyList:plist,format:.binary,options:0)
        let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
            .appendingPathComponent("1688-" + id + "-" + token.prefix(8) + ".webarchive")
        try archive.write(to:file,options:.withoutOverwriting)
        guard Stock.valid(file,id) else { throw DistributionError.message("归档校验未通过") }
        return file
    }
}
