import UIKit

/// What an alert or a link opens shows under an open sheet, where nobody sees
/// it. So the sheets close first, unless one holds words someone typed.
@MainActor
enum OpenSheets {
    // ponytail: with typed words in a sheet, the screen still opens behind it; ask "Leave this?" if people miss it.
    static func close() {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        // The lock screen has a window of its own, above this one.
        guard let root = windows.first(where: { $0.windowLevel == .normal })?.rootViewController,
              let sheet = root.presentedViewController, !sheet.isBeingDismissed, !holdsWork(sheet) else { return }
        root.dismiss(animated: false)
    }

    /// Typed words in it or in a sheet above it, or it asks not to be swiped away.
    static func holdsWork(_ sheet: UIViewController) -> Bool {
        sheet.isModalInPresentation || hasWords(sheet.view) || sheet.presentedViewController.map(holdsWork) == true
    }

    static func hasWords(_ view: UIView) -> Bool {
        if let field = view as? UITextField { return field.text?.isEmpty == false }
        if let text = view as? UITextView, text.isEditable { return !text.text.isEmpty }
        return view.subviews.contains(where: hasWords)
    }
}
