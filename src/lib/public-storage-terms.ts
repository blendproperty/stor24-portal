import { STORAGE_TERMS, STORAGE_TERMS_INTRODUCTION, STORAGE_TERMS_STATUS, STORAGE_TERMS_VERSION, storageTermsText } from "./storage-terms";

// The unsigned public copy shows current contact details. Agreement renderers retain the edition text.
const currentContact = (text: string) => text.replaceAll("+27 11 380 9400", "+27 87 235 7799");

export function publicStorageTerms() {
  return {
    version: STORAGE_TERMS_VERSION,
    status: STORAGE_TERMS_STATUS,
    introduction: STORAGE_TERMS_INTRODUCTION.map(currentContact),
    sections: STORAGE_TERMS.map(section => ({ ...section, body: currentContact(section.body) })),
    text: currentContact(storageTermsText()),
  };
}
