// Unbound Installer: a window that lists every Discord on this Mac and installs, repairs or removes Unbound in
// the one picked. The work is done by the injector bundled beside this executable (unbound-desktop-<arch>), which
// this app runs with `status --json` to list installs and `inject`, `repair` or `uninject --app <bundle>` to act.

import AppKit
import SwiftUI

// MARK: - Injector

struct StatusEntry: Decodable, Identifiable, Hashable {
	let channel: String
	let app: String
	let opener: String
	let state: String
	let runtime: String?

	var id: String { app }
}

struct StatusReport: Decodable {
	let runtime: String
	let installs: [StatusEntry]
	let denied: [String]
	let hint: String?
}

struct CommandResult {
	let code: Int32
	let output: String
}

enum Injector {
	static let hostName = "Unbound Installer"

	static var executable: URL {
		#if arch(arm64)
			let name = "unbound-desktop-arm64"
		#else
			let name = "unbound-desktop-x64"
		#endif
		return Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/\(name)")
	}

	static var dist: URL {
		Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/dist")
	}

	static func run(_ arguments: [String]) -> CommandResult {
		let process = Process()
		let pipe = Pipe()
		var environment = ProcessInfo.processInfo.environment

		environment["UNBOUND_HOST_APP"] = hostName
		process.executableURL = executable
		process.arguments = arguments
		process.environment = environment
		process.standardOutput = pipe
		process.standardError = pipe

		do {
			try process.run()
		} catch {
			return CommandResult(code: -1, output: "Could not start the injector: \(error.localizedDescription)")
		}

		let data = pipe.fileHandleForReading.readDataToEndOfFile()

		process.waitUntilExit()

		return CommandResult(code: process.terminationStatus, output: String(decoding: data, as: UTF8.self))
	}
}

// MARK: - Model

enum Action: String {
	case install = "inject"
	case repair = "repair"
	case uninstall = "uninject"

	var title: String {
		switch self {
		case .install: return "Install"
		case .repair: return "Repair"
		case .uninstall: return "Uninstall"
		}
	}
}

struct Notice: Identifiable {
	let id = UUID()
	let title: String
	let message: String
}

final class InstallerModel: ObservableObject {
	@Published var installs: [StatusEntry] = []
	@Published var selection: String?
	@Published var runtime = "~/Library/Application Support/Unbound/desktop"
	@Published var hint: String?
	@Published var busy = false
	@Published var log = ""
	@Published var notice: Notice?

	private var customApps: [String] = []

	var selected: StatusEntry? {
		installs.first { $0.app == selection }
	}

	func refresh() {
		busy = true

		let custom = customApps

		DispatchQueue.global(qos: .userInitiated).async {
			let found = Injector.run(["status", "--json"])
			let extra = custom.isEmpty
				? nil
				: Injector.run(["status", "--json"] + custom.flatMap { ["--app", $0] })

			DispatchQueue.main.async {
				self.busy = false
				self.apply(found, extra: extra)
			}
		}
	}

	private func decode(_ result: CommandResult) -> StatusReport? {
		guard result.code == 0, let data = result.output.data(using: .utf8) else { return nil }

		return try? JSONDecoder().decode(StatusReport.self, from: data)
	}

	private func apply(_ found: CommandResult, extra: CommandResult?) {
		guard let report = decode(found) else {
			log = found.output.trimmingCharacters(in: .whitespacesAndNewlines)
			installs = []
			return
		}

		var all = report.installs

		if let extra = extra, let more = decode(extra) {
			for entry in more.installs where !all.contains(where: { $0.app == entry.app }) {
				all.append(entry)
			}
		}

		runtime = report.runtime.replacingOccurrences(of: NSHomeDirectory(), with: "~")
		hint = all.isEmpty ? report.hint : nil
		installs = all

		if selected == nil {
			selection = (all.first { $0.channel == "stable" } ?? all.first)?.app
		}
	}

	func addCustom() {
		let panel = NSOpenPanel()

		panel.title = "Choose a Discord app"
		panel.prompt = "Choose"
		panel.allowedFileTypes = ["app"]
		panel.canChooseFiles = true
		panel.canChooseDirectories = false
		panel.treatsFilePackagesAsDirectories = false
		panel.directoryURL = URL(fileURLWithPath: "/Applications")

		guard panel.runModal() == .OK, let url = panel.url else { return }

		let path = url.path
		let check = Injector.run(["status", "--json", "--app", path])

		guard check.code == 0 else {
			notice = Notice(title: "That is not a Discord app", message: check.output.trimmingCharacters(in: .whitespacesAndNewlines))
			return
		}

		if !customApps.contains(path) {
			customApps.append(path)
		}

		selection = path
		refresh()
	}

	func perform(_ action: Action) {
		guard let install = selected else { return }

		busy = true
		log = "\(action.title)ing Unbound in \(install.app)…"

		DispatchQueue.global(qos: .userInitiated).async {
			let result = Injector.run([action.rawValue, "--app", install.app, "--dist", Injector.dist.path])

			DispatchQueue.main.async {
				let output = result.output.trimmingCharacters(in: .whitespacesAndNewlines)

				self.busy = false
				self.log = output
				self.notice = result.code == 0
					? Notice(title: InstallerModel.successTitle(action), message: InstallerModel.successMessage(action, output))
					: Notice(title: "\(action.title) failed", message: output)
				self.refresh()
			}
		}
	}

	static func successTitle(_ action: Action) -> String {
		switch action {
		case .install: return "Unbound is installed"
		case .repair: return "Unbound is repaired"
		case .uninstall: return "Unbound is removed"
		}
	}

	static func successMessage(_ action: Action, _ output: String) -> String {
		switch action {
		case .uninstall:
			return "Discord is back to normal.\n\n\(output)"
		default:
			return "Open Discord's settings: Unbound is at the top of the list. You can also press Cmd+Shift+U.\n\n\(output)"
		}
	}

	func openDataFolder() {
		let folder = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support/Unbound")

		try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
		NSWorkspace.shared.open(folder)
	}

	func openPrivacySettings(_ pane: String) {
		if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") {
			NSWorkspace.shared.open(url)
		}
	}
}

// MARK: - Look

enum Palette {
	static let window = Color(red: 0.118, green: 0.122, blue: 0.133)
	static let row = Color(red: 0.169, green: 0.176, blue: 0.192)
	static let rowSelected = Color(red: 0.208, green: 0.216, blue: 0.239)
	static let border = Color.white.opacity(0.08)
	static let accent = Color(red: 0.345, green: 0.396, blue: 0.949)
	static let green = Color(red: 0.137, green: 0.647, blue: 0.353)
	static let blue = Color(red: 0.235, green: 0.424, blue: 0.894)
	static let red = Color(red: 0.855, green: 0.216, blue: 0.235)
	static let grey = Color(red: 0.294, green: 0.302, blue: 0.333)
	static let warning = Color(red: 0.98, green: 0.659, blue: 0.102)
}

struct FilledButtonStyle: ButtonStyle {
	let color: Color

	func makeBody(configuration: Configuration) -> some View {
		configuration.label
			.font(.system(size: 13, weight: .semibold))
			.foregroundColor(.white)
			.padding(.horizontal, 18)
			.padding(.vertical, 8)
			.background(
				RoundedRectangle(cornerRadius: 6)
					.fill(color.opacity(configuration.isPressed ? 0.7 : 1))
			)
	}
}

struct StateBadge: View {
	let state: String

	private var style: (String, Color) {
		switch state {
		case "injected": return ("Unbound installed", Palette.green)
		case "clean": return ("Not installed", Palette.grey)
		case "stale": return ("Needs repair", Palette.warning)
		case "broken": return ("Broken: reinstall Discord", Palette.red)
		case "foreign": return ("Another mod installed", Palette.red)
		default: return (state, Palette.grey)
		}
	}

	var body: some View {
		Text(style.0)
			.font(.system(size: 10, weight: .bold))
			.foregroundColor(.white)
			.padding(.horizontal, 6)
			.padding(.vertical, 2)
			.background(Capsule().fill(style.1))
	}
}

struct InstallRow: View {
	let install: StatusEntry
	let selected: Bool
	let choose: () -> Void

	private var title: String {
		switch install.channel {
		case "stable": return "Discord Stable"
		case "ptb": return "Discord PTB"
		case "canary": return "Discord Canary"
		case "development": return "Discord Development"
		default: return "Discord"
		}
	}

	var body: some View {
		Button(action: choose) {
			HStack(alignment: .center, spacing: 12) {
				Image(systemName: selected ? "largecircle.fill.circle" : "circle")
					.font(.system(size: 15))
					.foregroundColor(selected ? Palette.accent : .secondary)
				VStack(alignment: .leading, spacing: 3) {
					HStack(spacing: 8) {
						Text(title).font(.system(size: 13, weight: .semibold)).foregroundColor(.white)
						StateBadge(state: install.state)
					}
					Text(install.app.replacingOccurrences(of: NSHomeDirectory(), with: "~"))
						.font(.system(size: 11))
						.foregroundColor(.secondary)
						.lineLimit(1)
						.truncationMode(.middle)
				}
				Spacer(minLength: 0)
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 10)
			.contentShape(Rectangle())
			.background(
				RoundedRectangle(cornerRadius: 8)
					.fill(selected ? Palette.rowSelected : Palette.row)
			)
			.overlay(
				RoundedRectangle(cornerRadius: 8)
					.stroke(selected ? Palette.accent.opacity(0.8) : Palette.border, lineWidth: 1)
			)
		}
		.buttonStyle(PlainButtonStyle())
	}
}

struct InstallerView: View {
	@ObservedObject var model: InstallerModel

	private var version: String {
		Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
	}

	private var canAct: Bool {
		!model.busy && model.selected != nil
	}

	var body: some View {
		VStack(alignment: .leading, spacing: 14) {
			header
			Rectangle().fill(Palette.border).frame(height: 1)

			if let hint = model.hint {
				fullDiskAccessBanner(hint)
			}

			Text("Please select an install to patch")
				.font(.system(size: 14, weight: .semibold))
				.foregroundColor(.white)

			ScrollView {
				VStack(spacing: 8) {
					if model.installs.isEmpty && !model.busy {
						Text("No Discord install found. Install Discord, open it once, then press Refresh.")
							.font(.system(size: 12))
							.foregroundColor(.secondary)
							.frame(maxWidth: .infinity, alignment: .leading)
							.padding(12)
							.background(RoundedRectangle(cornerRadius: 8).fill(Palette.row))
					}

					ForEach(model.installs) { install in
						InstallRow(install: install, selected: model.selection == install.app) {
							model.selection = install.app
						}
					}
				}
			}
			.frame(maxHeight: .infinity)

			HStack(spacing: 10) {
				Text("Or choose a custom location")
					.font(.system(size: 12))
					.foregroundColor(.secondary)
				Button("Browse…") { model.addCustom() }
				Spacer()
				Button("Refresh") { model.refresh() }
					.disabled(model.busy)
			}

			Rectangle().fill(Palette.border).frame(height: 1)

			HStack(spacing: 10) {
				actionButton(.install, color: Palette.green)
				actionButton(.repair, color: Palette.blue)
				actionButton(.uninstall, color: Palette.red)
				Spacer()
				if model.busy {
					ProgressView().scaleEffect(0.6).frame(width: 20, height: 20)
				}
				Button("Open Unbound folder") { model.openDataFolder() }
					.buttonStyle(FilledButtonStyle(color: Palette.grey))
			}

			if !model.log.isEmpty {
				ScrollView {
					Text(model.log)
						.font(.system(size: 11, design: .monospaced))
						.foregroundColor(.secondary)
						.frame(maxWidth: .infinity, alignment: .leading)
						.padding(8)
				}
				.frame(height: 70)
				.background(RoundedRectangle(cornerRadius: 6).fill(Color.black.opacity(0.25)))
			}
		}
		.padding(22)
		.frame(width: 640, height: 560)
		.background(Palette.window)
		.preferredColorScheme(.dark)
		.alert(item: $model.notice) { notice in
			Alert(title: Text(notice.title), message: Text(notice.message), dismissButton: .default(Text("OK")))
		}
		.onAppear { model.refresh() }
	}

	private var header: some View {
		HStack(spacing: 12) {
			Image(nsImage: NSApp.applicationIconImage)
				.resizable()
				.frame(width: 44, height: 44)
			VStack(alignment: .leading, spacing: 2) {
				Text("Unbound Installer")
					.font(.system(size: 20, weight: .bold))
					.foregroundColor(.white)
				Text("Files will be copied to \(model.runtime)")
					.font(.system(size: 11))
					.foregroundColor(.secondary)
			}
			Spacer()
			Text("v\(version)")
				.font(.system(size: 11, weight: .medium))
				.foregroundColor(.secondary)
		}
	}

	private func fullDiskAccessBanner(_ hint: String) -> some View {
		HStack(alignment: .top, spacing: 10) {
			Image(systemName: "exclamationmark.triangle.fill").foregroundColor(Palette.warning)
			VStack(alignment: .leading, spacing: 8) {
				Text(hint).font(.system(size: 12)).foregroundColor(.white)
				Button("Open Full Disk Access settings") { model.openPrivacySettings("Privacy_AllFiles") }
					.buttonStyle(FilledButtonStyle(color: Palette.blue))
			}
			Spacer(minLength: 0)
		}
		.padding(12)
		.background(RoundedRectangle(cornerRadius: 8).fill(Palette.warning.opacity(0.12)))
	}

	private func actionButton(_ action: Action, color: Color) -> some View {
		Button(action.title) { model.perform(action) }
			.buttonStyle(FilledButtonStyle(color: color))
			.disabled(!canAct)
			.opacity(canAct ? 1 : 0.45)
	}
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate {
	func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
		true
	}
}

@main
struct UnboundInstallerApp: App {
	@NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
	@StateObject private var model = InstallerModel()

	var body: some Scene {
		WindowGroup {
			InstallerView(model: model)
		}
	}
}
