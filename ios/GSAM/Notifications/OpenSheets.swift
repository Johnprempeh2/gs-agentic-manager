import UIKit

/// What an alert or a link opens shows under an open sheet, where nobody sees
/// it. So the sheets close first. If one holds words someone typed, it asks.
@MainActor
enum OpenSheets {
    private static weak var asking: UIAlertController?

    /// Closes the sheets, then opens. Someone who stays keeps their words, and nothing opens behind them.
    static func close(then open: @escaping @MainActor () -> Void = {}) {
        // A second alert, tapped while the first still asks, takes its place.
        if let asking {
            asking.presentingViewController?.dismiss(animated: false)
            Self.asking = nil
        }
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        // The lock screen has a window of its own, above this one.
        guard let root = windows.first(where: { $0.windowLevel == .normal })?.rootViewController,
              let sheet = root.presentedViewController else { return open() }
        // A page that still slides away counts as open until it is gone.
        if sheet.isBeingDismissed {
            Task {
                await closed(sheet)
                close(then: open)
            }
            return
        }
        guard holdsWork(sheet) else { return leave(root, then: open) }
        let alert = question { leave(root, then: open) }
        asking = alert
        top(sheet).present(alert, animated: true)
    }

    /// SwiftUI notes that a page has closed a moment after it has, by clearing what it showed.
    /// A link set before that is cleared with it, and nothing opens.
    private static func leave(_ root: UIViewController, then open: @escaping @MainActor () -> Void) {
        let sheet = root.presentedViewController
        root.dismiss(animated: false)
        Task {
            if let sheet { await closed(sheet) }
            open()
        }
    }

    /// Waits until a closing page is gone and SwiftUI has noted it.
    static func closed(_ sheet: UIViewController) async {
        while sheet.presentingViewController != nil, sheet.isBeingDismissed { try? await Task.sleep(for: .milliseconds(50)) }
        try? await Task.sleep(for: .milliseconds(150))
    }

    static func question(leave: @escaping @MainActor () -> Void) -> UIAlertController {
        let alert = UIAlertController(title: "Leave this page?", message: "Anything you have not sent or saved here will be lost.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Stay", style: .cancel))
        alert.addAction(UIAlertAction(title: "Leave", style: .destructive) { _ in leave() })
        return alert
    }

    static func top(_ sheet: UIViewController) -> UIViewController {
        guard let next = sheet.presentedViewController, !next.isBeingDismissed else { return sheet }
        return top(next)
    }

    /// Typed words in it or in a sheet above it, or it asks not to be swiped away.
    static func holdsWork(_ sheet: UIViewController) -> Bool {
        sheet.isModalInPresentation || hasWords(sheet.view) || sheet.presentedViewController.map(holdsWork) == true
    }

    static func hasWords(_ view: UIView) -> Bool {
        // A search is quick to type again.
        if view is UISearchTextField { return false }
        if let field = view as? UITextField { return field.text?.isEmpty == false }
        if let text = view as? UITextView, text.isEditable { return !text.text.isEmpty }
        return view.subviews.contains(where: hasWords)
    }
}
