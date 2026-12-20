// Runs in Electron main. Contacts access is requested only on the foreground consent path.
#import <AppKit/AppKit.h>
#import <Contacts/Contacts.h>
#include <node_api.h>

#import "selected-folders.h"

static NSString *contactsAuthorization(void) {
  switch ([CNContactStore authorizationStatusForEntityType:CNEntityTypeContacts]) {
    case CNAuthorizationStatusNotDetermined: return @"notDetermined";
    case CNAuthorizationStatusRestricted: return @"restricted";
    case CNAuthorizationStatusDenied: return @"denied";
    case CNAuthorizationStatusAuthorized: return @"fullAccess";
    default: return @"unsupported";
  }
}

static NSString *bounded(NSString *value, NSUInteger limit) {
  if (value.length <= limit) return value ?: @"";
  // The output limit is in UTF-16 units. Keep surrogate pairs intact at the boundary.
  if (CFStringIsSurrogateHighCharacter([value characterAtIndex:limit-1])) limit--;
  return [value substringToIndex:limit];
}

static NSArray *searchContacts(NSDictionary *op) {
  NSString *state = contactsAuthorization();
  if (![state isEqual:@"fullAccess"]) return nil;
  if (![op[@"action"] isEqual:@"searchContacts"]) return nil;
  NSString *query = op[@"query"];
  NSNumber *requestedLimit = op[@"limit"];
  if (![query isKindOfClass:NSString.class] || query.length < 1 || query.length > 256 ||
      [query rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
      [query rangeOfCharacterFromSet:NSCharacterSet.alphanumericCharacterSet].location == NSNotFound ||
      ![requestedLimit isKindOfClass:NSNumber.class] || requestedLimit.integerValue < 1 ||
      requestedLimit.integerValue > 25) return nil;
  NSPredicate *predicate = nil;
  if ([op[@"by"] isEqual:@"name"]) {
    predicate = [CNContact predicateForContactsMatchingName:query];
  } else if ([op[@"by"] isEqual:@"email"]) {
    predicate = [CNContact predicateForContactsMatchingEmailAddress:query];
  } else if ([op[@"by"] isEqual:@"phone"]) {
    predicate = [CNContact predicateForContactsMatchingPhoneNumber:[CNPhoneNumber phoneNumberWithStringValue:query]];
  }
  if (!predicate) return nil;

  NSArray *keys = @[[CNContactFormatter descriptorForRequiredKeysForStyle:CNContactFormatterStyleFullName],
    CNContactOrganizationNameKey, CNContactJobTitleKey, CNContactEmailAddressesKey, CNContactPhoneNumbersKey];
  CNContactFetchRequest *request = [[CNContactFetchRequest alloc] initWithKeysToFetch:keys];
  request.predicate = predicate;
  NSMutableArray *results = [NSMutableArray array];
  CNContactStore *store = [CNContactStore new];
  NSError *error = nil;
  BOOL succeeded = [store enumerateContactsWithFetchRequest:request error:&error usingBlock:^(CNContact *contact, BOOL *stop) {
    NSMutableArray *emails = [NSMutableArray array];
    NSMutableArray *phones = [NSMutableArray array];
    for (CNLabeledValue<NSString *> *entry in contact.emailAddresses) {
      [emails addObject:bounded(entry.value, 320)];
      if (emails.count == 5) break;
    }
    for (CNLabeledValue<CNPhoneNumber *> *entry in contact.phoneNumbers) {
      [phones addObject:bounded(entry.value.stringValue, 64)];
      if (phones.count == 5) break;
    }
    [results addObject:@{
      @"displayName":bounded([CNContactFormatter stringFromContact:contact style:CNContactFormatterStyleFullName], 256),
      @"organization":bounded(contact.organizationName, 256),
      @"jobTitle":bounded(contact.jobTitle, 256),
      @"emails":emails, @"phones":phones
    }];
    *stop = results.count >= requestedLimit.unsignedIntegerValue;
  }];
  return succeeded ? results : nil;
}

static id execute(NSDictionary *input) {
  if ([input[@"entity"] isEqual:@"folders"]) return selectedFolders(input);
  if (![input[@"entity"] isEqual:@"contacts"]) return nil;
  if ([input[@"kind"] isEqual:@"status"]) return contactsAuthorization();
  if ([input[@"kind"] isEqual:@"operation"]) return searchContacts(input[@"operation"]);
  if (![input[@"kind"] isEqual:@"request"]) return nil;

  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  CNContactStore *store = [CNContactStore new];
  dispatch_sync(dispatch_get_main_queue(), ^{
    if (!NSApp.isActive || !NSApp.keyWindow || ![contactsAuthorization() isEqual:@"notDetermined"]) {
      dispatch_semaphore_signal(done);
      return;
    }
    [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError *error) {
      dispatch_semaphore_signal(done);
    }];
  });
  dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC));
  return contactsAuthorization();
}

#define ADDON_LABEL "Local read connectors"
#include "../eventkit-macos/binding.h"
