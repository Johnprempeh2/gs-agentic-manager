import Contacts
import ContactsUI
import SwiftUI

extension WSContact {
    /// This person as a contact the Contacts app can save.
    func card(company: String) -> CNContact {
        let card = CNMutableContact()
        let parts = (try? PersonNameComponents(name)) ?? PersonNameComponents(givenName: name)
        card.namePrefix = parts.namePrefix ?? ""
        card.givenName = parts.givenName ?? ""
        card.middleName = parts.middleName ?? ""
        card.familyName = parts.familyName ?? ""
        card.nameSuffix = parts.nameSuffix ?? ""
        card.organizationName = company
        card.jobTitle = role ?? ""
        if let phone, !phone.isEmpty {
            card.phoneNumbers = [CNLabeledValue(label: CNLabelWork, value: CNPhoneNumber(stringValue: phone))]
        }
        if let email, !email.isEmpty {
            card.emailAddresses = [CNLabeledValue(label: CNLabelWork, value: email as NSString)]
        }
        return card
    }
}

/// Apple's own New Contact screen, filled in. The person checks it and saves;
/// GSAM never reads their contacts.
struct SaveContactView: UIViewControllerRepresentable {
    let card: CNContact
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UINavigationController {
        let editor = CNContactViewController(forNewContact: card)
        editor.contactStore = CNContactStore()
        editor.delegate = context.coordinator
        return UINavigationController(rootViewController: editor)
    }

    func updateUIViewController(_: UINavigationController, context _: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator { dismiss() } }

    final class Coordinator: NSObject, CNContactViewControllerDelegate {
        let done: () -> Void
        init(done: @escaping () -> Void) { self.done = done }
        func contactViewController(_: CNContactViewController, didCompleteWith _: CNContact?) { done() }
    }
}
