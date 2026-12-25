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
              let sheet = root.presentedViewController, !sheet.isBeingDismissed else { return open() }
        guard holdsWork(sheet) else {
            root.dismiss(animated: false)
            return open()
        }
        let alert = question {
            root.dismiss(animated: false)
            open()
        }
        asking = alert
        top(sheet).present(alert, animated: true)
    }

    static func question(leave: @escaping @MainActor () -> Void) -> UIAlertController {
        let alert = UIAlertController(title: "Leave this page?", message: "Anything you have not sent or saved here will be lost.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Stay", style: .cancel))
        alert.addAction(UIAlertAction(title: "Leave", style: .destructive) { _ in leave() })
        return alert
    }

    private static func top(_ sheet: UIViewController) -> UIViewController {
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
