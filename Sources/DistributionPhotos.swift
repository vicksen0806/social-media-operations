import CryptoKit
import Foundation
@preconcurrency import Photos

@MainActor
enum DistributionPhotos {
    nonisolated private static let albumName = "素材库"
    private static let indexKey = "distribution-photo-identifiers"

    static func add(_ images: [URL]) async throws {
        let access = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        guard access == .authorized else {
            throw DistributionError.message("分发包已保存。请在系统「隐私与安全性 → 照片」允许Studio访问，再点继续加入素材库。")
        }

        let matching = PHFetchOptions()
        matching.predicate = NSPredicate(format: "title == %@", albumName)
        let matches = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: matching)
        guard matches.count <= 1 else {
            throw DistributionError.message("照片里有多个同名的「素材库」，请先保留一个再继续。")
        }
        let album = matches.firstObject
        let albumAssets = album.map { PHAsset.fetchAssets(in: $0, options: nil) }
        let libraryIndex = StudioPreferences.store.dictionary(forKey: indexKey) as? [String: String] ?? [:]

        var alreadyInAlbum = Set<String>()
        var albumByFilename: [String: PHAsset] = [:]
        albumAssets?.enumerateObjects { asset, _, _ in
            alreadyInAlbum.insert(asset.localIdentifier)
            for resource in PHAssetResource.assetResources(for: asset) {
                albumByFilename[resource.originalFilename] = asset
            }
        }

        var plan: [String: URL] = [:]
        var known: [String: PHAsset] = [:]
        var superseded: [PHAsset] = []
        for url in images {
            let hash = try digest(url)
            let sameName = albumByFilename[url.lastPathComponent]
            if let id = libraryIndex[hash],
               let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject {
                known[hash] = asset
                if let sameName, sameName.localIdentifier != asset.localIdentifier {
                    superseded.append(sameName)
                }
            } else if let sameName,
                      try await matchesFile(sameName, filename: url.lastPathComponent, hash: hash) {
                known[hash] = sameName
            } else {
                plan[hash] = url
                if let sameName { superseded.append(sameName) }
            }
        }

        let assetsToAdd = known.values.filter { !alreadyInAlbum.contains($0.localIdentifier) }
        if !plan.isEmpty || !assetsToAdd.isEmpty || !superseded.isEmpty {
            try await commit(album: album, assets: assetsToAdd, files: Array(plan.values), replacing: superseded)
        }
        guard let savedAlbum = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: matching).firstObject
        else { throw DistributionError.message("无法验证「素材库」相簿。") }
        var savedNames: [String: String] = [:]
        var savedIDs = Set<String>()
        PHAsset.fetchAssets(in: savedAlbum, options: nil).enumerateObjects { asset, _, _ in
            savedIDs.insert(asset.localIdentifier)
            for resource in PHAssetResource.assetResources(for: asset) {
                savedNames[resource.originalFilename] = asset.localIdentifier
            }
        }
        var updated = libraryIndex
        for (digest, asset) in known where savedIDs.contains(asset.localIdentifier) { updated[digest] = asset.localIdentifier }
        for (digest, url) in plan { updated[digest] = savedNames[url.lastPathComponent] }
        StudioPreferences.store.set(updated, forKey: indexKey)
        guard known.allSatisfy({ savedIDs.contains($0.value.localIdentifier) }),
              plan.allSatisfy({ savedNames[$0.value.lastPathComponent] != nil }) else {
            throw DistributionError.message("分发包已保存，但部分图片未加入「素材库」。请点继续重试。")
        }
    }

    private static func digest(_ url: URL) throws -> String {
        SHA256.hash(data: try Data(contentsOf: url, options: .mappedIfSafe))
            .map { String(format: "%02x", $0) }.joined()
    }

    private static func matchesFile(_ asset: PHAsset, filename: String, hash: String) async throws -> Bool {
        guard let resource = PHAssetResource.assetResources(for: asset)
            .first(where: { $0.type == .photo && $0.originalFilename == filename }) else { return false }
        let target = FileManager.default.temporaryDirectory.appendingPathComponent("relief-photo-\(UUID()).png")
        defer { try? FileManager.default.removeItem(at: target) }
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        try await PHAssetResourceManager.default().writeData(for: resource, toFile: target, options: options)
        return try digest(target) == hash
    }

    // PhotoKit invokes the change block on its own queue.
    nonisolated private static func commit(album: PHAssetCollection?, assets: [PHAsset], files: [URL], replacing: [PHAsset]) async throws {
        let changes: @Sendable () -> Void = {
            let target: PHAssetCollectionChangeRequest?
            if let album { target = PHAssetCollectionChangeRequest(for: album) }
            else { target = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: albumName) }
            guard let target else { return }
            if !assets.isEmpty { target.addAssets(assets as NSArray) }
            if !replacing.isEmpty { target.removeAssets(replacing as NSArray) }
            for url in files {
                guard let created = PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url),
                      let placeholder = created.placeholderForCreatedAsset else { continue }
                target.addAssets([placeholder] as NSArray)
            }
        }
        try await PHPhotoLibrary.shared().performChanges(changes)
    }

}
