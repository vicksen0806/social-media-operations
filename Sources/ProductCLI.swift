import AppKit
import CryptoKit
import ImageIO

enum ProductCLI {
    static func run(_ args: [String]) throws -> Int32 {
        let (data, code) = try perform(args)
        FileHandle.standardOutput.write(data)
        return code
    }

    static func perform(_ args: [String]) throws -> (Data, Int32) {
        let invalid = DistributionError.message("product inspect [--id ID [--project DIR] | --article CODE | --project DIR] 或 product bind --id ID --project DIR --sku 规格=main-001.png [--skip-sku 规格]，再 product fill --project DIR [--execute]。不支持提交。")
        guard let action = args.first, ["fill","inspect","bind","return","images"].contains(action) else { throw invalid }
        let imagesOnly = action == "images"
        var rest = args.dropFirst(), id = "", path = "", execute = false
        var article = "", reviewToken = ""
        var replace = false, newList = false, refreshList = false
        var pendingSource: String?
        var sku = [String:String]()
        var skippedSpecs = [String]()
        while let flag = rest.popFirst() {
            if flag == "--refresh-list", action == "inspect", !refreshList { refreshList = true; continue }
            if flag == "--new-list", action == "inspect", !newList { newList = true; continue }
            if flag == "--replace", action == "bind", !replace { replace = true; continue }
            if flag == "--execute", !execute { execute = true; continue }
            guard let value = rest.popFirst(), !value.isEmpty, !value.hasPrefix("--") else { throw invalid }
            switch flag {
            case "--id" where id.isEmpty && value.wholeMatch(of: #/[a-fA-F0-9]{24}/#) != nil: id = value.lowercased()
            case "--review-token" where action == "return" && reviewToken.isEmpty && value.utf8.count <= 160: reviewToken = value
            case "--article" where action == "inspect" && article.isEmpty: article = value
            case "--project" where path.isEmpty: path = value
            case "--skip-sku" where action == "bind":
                skippedSpecs.append(value)
            case "--sku":
                let pair = value.components(separatedBy: "=")
                guard pair.count == 2, !pair[0].isEmpty, sku[pair[0]] == nil else { throw invalid }
                sku[pair[0]] = pair[1]
            default: throw invalid
            }
        }
        guard action != "bind" || !execute else { throw invalid }
        if action == "return" {
            guard !execute, path.isEmpty, sku.isEmpty, !id.isEmpty,
                  reviewToken.hasPrefix(id + ":"), reviewToken.split(separator:":").count == 4 else { throw invalid }
        }
        var saved: ProductBinding?, candidate: ProductBinding?
        let directory = URL(fileURLWithPath:path,isDirectory:true)
        if !path.isEmpty && action != "inspect" {
            saved = try ProductBinding.read(directory)
            if action == "bind", saved != nil, !replace { throw DistributionError.message("已有绑定，请先核对再明确更新。") }
            if action == "fill", let saved {
                if id.isEmpty { id = saved.itemID }
                if sku.isEmpty { sku = saved.mapping }
                skippedSpecs = saved.skippedSpecs
            } else if action == "fill", id.isEmpty || sku.isEmpty {
                throw DistributionError.message("此目录尚未绑定，请先选择商品和对应规格图并保存绑定。")
            }
        }
        if action == "inspect" {
            guard !newList || (!path.isEmpty && id.isEmpty),
                  article.isEmpty || (id.isEmpty && path.isEmpty) else { throw invalid }
            if !path.isEmpty {
                if let record = try ProductBinding.read(directory) {
                    guard !newList else { throw DistributionError.message("已有绑定，禁止按新品刷新。") }
                    guard id.isEmpty || id == record.itemID else { throw DistributionError.message("商品 ID 与绑定身份不符。") }
                    id = record.itemID
                    article = record.article
                } else {
                    let source = try String(contentsOf:directory.appendingPathComponent("source-specs-001.txt"),encoding:.utf8)
                    guard let code = ProductBinding.articleNumber(source) else {
                        throw DistributionError.message("档案缺少唯一货号，请输入商品 ID 或货号。")
                    }
                    if newList || !id.isEmpty { pendingSource = source }
                    article = code
                }
            }
            if !article.isEmpty {
                guard article == article.trimmingCharacters(in:.whitespacesAndNewlines),
                      article.rangeOfCharacter(from:CharacterSet.controlCharacters.union(CharacterSet(charactersIn:",，"))) == nil else { throw invalid }
            }
        }
        var plan: [String:Any] = ["id":id,"execute":execute,"sku":sku,"article":article]
        if action == "return" {
            plan["action"] = action
            plan["reviewToken"] = reviewToken
        } else if action == "inspect" {
            guard !execute, sku.isEmpty else { throw invalid }
            if refreshList {
                guard path.isEmpty, id.isEmpty, article.isEmpty, !newList else { throw invalid }
                plan["refreshList"] = true
            }
            if let source = pendingSource {
                plan[newList ? "newList" : "firstBinding"] = true
                plan["source"] = source
                plan["offerID"] = try ProductBinding.offerNumber(source)
            }
        } else {
            guard !path.isEmpty, !id.isEmpty, imagesOnly
                    ? (path.hasPrefix("/") && sku.isEmpty && saved == nil)
                    : ProductBinding.validSpecs(sku,skipping:skippedSpecs) else { throw invalid }
            plan["skippedSpecs"] = skippedSpecs
            let dir = URL(fileURLWithPath:path,isDirectory:true)
            let files = try FileManager.default.contentsOfDirectory(atPath: dir.path)
            var names = [String:String](), hashes = [String:String]()
            for kind in ["main","detail"] {
                let images = files.filter { $0.hasPrefix(kind+"-") }.sorted()
                guard !images.isEmpty else { throw DistributionError.message("缺少 " + kind) }
                for (i,file) in images.enumerated() {
                    let url = dir.appendingPathComponent(file)
                    guard file == String(format:"%@-%03d.png",kind,i+1),
                          try url.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile == true,
                          try url.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true,
                          let data = try? Data(contentsOf:url), data.count <= 3*1024*1024,
                          let source = CGImageSourceCreateWithData(data as CFData,nil),
                          CGImageSourceGetType(source) as String? == "public.png",
                          let image = CGImageSourceCreateImageAtIndex(source,0,nil),
                          kind != "main" || image.width == image.height || abs(image.width*4-image.height*3) <= 4 else {
                        throw DistributionError.message("请检查编号、图片、比例或 3MB 限制：" + file)
                    }
                    let hash = SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined()
                    hashes[file] = hash
                    names[file] = String(hash.prefix(20))+"-"+file
                }
                plan[kind] = images
            }
            guard sku.values.allSatisfy({ $0.hasPrefix("main-") && names[$0] != nil }) else { throw invalid }
            plan["names"] = names
            plan["folder"] = dir.path
            let source = (try? String(contentsOf:dir.appendingPathComponent("source-specs-001.txt"),encoding:.utf8)) ?? ""
            plan["source"] = source
            if imagesOnly {
                guard let code = ProductBinding.articleNumber(source) else { throw invalid }
                plan["article"] = code
                plan["offerID"] = try ProductBinding.offerNumber(source)
                plan["imagesOnly"] = true
                plan["firstBinding"] = true
                pendingSource = source
            }
            if saved != nil || action == "bind" {
                let record = try ProductBinding.make(dir,source:source,id:id,sku:sku,hashes:hashes,
                    skippedSpecs:skippedSpecs,platformArticle:saved?.article)
                try saved?.verify(record,allowRemap:replace)
                candidate = record
                plan["article"] = record.article
                plan["offerID"] = record.offerID
                if let supplier = record.supplierArticle { plan["supplierArticle"] = supplier }
                if saved == nil { plan["firstBinding"] = true }
            }
        }
        guard let script = Bundle.main.url(forResource:"product-driver",withExtension:"js") else { throw invalid }
        let lock = open(NSHomeDirectory()+"/Library/Caches/local.studio.media.cli.lock",O_CREAT | O_RDWR | O_NOFOLLOW,0o600)
        guard lock >= 0 else { throw DistributionError.message("无法打开操作锁") }
        defer { close(lock) }
        guard flock(lock,LOCK_EX | LOCK_NB) == 0 else { throw DistributionError.message("有其他浏览器任务运行") }
        let specs = directory.appendingPathComponent("source-specs-001.txt")
        func checkSnapshot() throws {
            guard try ProductBinding.read(directory) == saved,
                  try String(contentsOf:specs,encoding:.utf8) == plan["source"] as? String else {
                throw DistributionError.message("商品来源或绑定已变化，请重新核对。")
            }
        }
        if pendingSource != nil || candidate != nil { try checkSnapshot() }
        let proc = Process(), pipe = Pipe()
        proc.executableURL = URL(fileURLWithPath:"/usr/bin/osascript")
        proc.arguments = ["-l","JavaScript",script.path,String(decoding:try JSONSerialization.data(withJSONObject:plan),as:UTF8.self), script.deletingLastPathComponent().appendingPathComponent("product-page.js").path]
        proc.standardOutput = pipe
        try proc.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        guard proc.terminationStatus == 0, let result = try JSONSerialization.jsonObject(with:data) as? [String:Any] else {
            throw DistributionError.message("千帆操作中断，请核对页面")
        }
        if (action == "bind" || action == "fill"), result["ok"] as? Bool == true {
            guard result["id"] as? String == id, result["submitted"] as? Bool == false,
                  result["status"] as? String == (execute ? "review" : "checked"),
                  let product = result["product"] as? [String:Any],
                  let specs = product["names"] as? [String],
                  specs.count == sku.count + skippedSpecs.count,
                  Set(specs) == Set(sku.keys).union(skippedSpecs),
                  result["sku"] as? [String:String] == sku,
                  let skipped = result["skippedSpecs"] as? [String],
                  skipped.count == skippedSpecs.count, Set(skipped) == Set(skippedSpecs),
                  !execute || result["enabledSpecs"] as? [String] == specs.filter({ sku[$0] != nil }) else {
                throw DistributionError.message("商品或规格回执异常，请保留现场并核对编辑页。")
            }
        }
        if action == "bind", let candidate, result["ok"] as? Bool == true {
            try checkSnapshot()
            guard result["id"] as? String == id,
                  let product = result["product"] as? [String:Any],
                  let code = product["code"] as? String,
                  let source = plan["source"] as? String else {
                throw DistributionError.message("千帆商品 ID 或货号回执异常，未写入绑定。")
            }
            let confirmed = try ProductBinding.make(directory,source:source,id:id,sku:sku,
                                                    hashes:candidate.hashes,skippedSpecs:skippedSpecs,platformArticle:code)
            try saved?.verify(confirmed,allowRemap:replace)
            try confirmed.save(directory, previous:saved)
            var reply = result
            reply["status"] = "bound"
            return (try JSONSerialization.data(withJSONObject:reply) + Data([10]),0)
        }
        return (data, result["ok"] as? Bool == true ? 0 : 1)
    }
}
