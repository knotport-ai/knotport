// Loaded only by Electron main. One store, one serial queue, no helper or child process.
#import <AppKit/AppKit.h>
#import <EventKit/EventKit.h>
#include <node_api.h>

static EKEventStore *store;
static dispatch_queue_t queue;

static NSString *authorization(EKEntityType entity) {
  switch ([EKEventStore authorizationStatusForEntityType:entity]) {
    case EKAuthorizationStatusNotDetermined: return @"notDetermined";
    case EKAuthorizationStatusRestricted: return @"restricted";
    case EKAuthorizationStatusDenied: return @"denied";
    case EKAuthorizationStatusWriteOnly: return @"writeOnly";
    case EKAuthorizationStatusFullAccess: return @"fullAccess";
    default: return @"unsupported";
  }
}

static NSDate *date(NSString *text) {
  NSISO8601DateFormatter *format = [NSISO8601DateFormatter new];
  if ([text containsString:@"."]) format.formatOptions |= NSISO8601DateFormatWithFractionalSeconds;
  return [format dateFromString:text];
}

static NSString *stampInZone(NSDate *value, NSTimeZone *zone) {
  if (!value) return @"";
  NSISO8601DateFormatter *format = [NSISO8601DateFormatter new];
  format.formatOptions |= NSISO8601DateFormatWithFractionalSeconds;
  if (zone) format.timeZone = zone;
  return [format stringFromDate:value];
}

static NSString *stamp(NSDate *value) { return stampInZone(value,nil); }

static NSString *bounded(NSString *value) {
  if (!value) return @"";
  return value.length <= 512 ? value : [value substringWithRange:
    [value rangeOfComposedCharacterSequencesForRange:NSMakeRange(0,512)]];
}

static NSDictionary *row(EKCalendarItem *item) {
  NSMutableDictionary *result = [@{
    @"id":item.calendarItemIdentifier, @"title":bounded(item.title),
    @"calendarId":item.calendar.calendarIdentifier, @"modified":stamp(item.lastModifiedDate),
    @"recurring":@(item.hasRecurrenceRules)
  } mutableCopy];
  if ([item isKindOfClass:EKEvent.class]) {
    EKEvent *event = (EKEvent *)item;
    result[@"start"] = stamp(event.startDate);
    result[@"end"] = stamp(event.endDate);
    result[@"allDay"] = @(event.allDay);
  } else {
    EKReminder *reminder = (EKReminder *)item;
    result[@"completed"] = @(reminder.completed);
    NSDateComponents *due = reminder.dueDateComponents;
    if (due) {
      NSCalendar *calendar = [NSCalendar calendarWithIdentifier:NSCalendarIdentifierGregorian];
      if (due.timeZone) calendar.timeZone = due.timeZone;
      result[@"due"] = stamp([calendar dateFromComponents:due]);
    }
  }
  return result;
}

static NSArray *events(EKCalendar *calendar, NSDate *start, NSDate *end) {
  if (!start || !end || [end timeIntervalSinceDate:start] <= 0 ||
      [end timeIntervalSinceDate:start] > 31 * 86400) return nil;
  NSPredicate *predicate = [store predicateForEventsWithStartDate:start endDate:end calendars:@[calendar]];
  return [[store eventsMatchingPredicate:predicate]
    sortedArrayUsingSelector:@selector(compareStartDateWithEvent:)];
}

static id reminders(EKCalendar *calendar, NSDictionary *op) {
  NSPredicate *predicate = [op[@"completed"] boolValue]
    ? [store predicateForCompletedRemindersWithCompletionDateStarting:nil ending:nil calendars:@[calendar]]
    : [store predicateForIncompleteRemindersWithDueDateStarting:nil ending:nil calendars:@[calendar]];
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  __block NSArray *items;
  id task = [store fetchRemindersMatchingPredicate:predicate completion:^(NSArray *found) {
    items = found;
    dispatch_semaphore_signal(done);
  }];
  if (dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW, 15 * NSEC_PER_SEC))) {
    [store cancelFetchRequest:task];
    return nil;
  }
  if (!items) return nil;
  NSMutableArray *results = [NSMutableArray array];
  for (EKReminder *item in items) {
    if (results.count >= [op[@"limit"] unsignedIntegerValue]) break;
    [results addObject:row(item)];
  }
  return results;
}

static id mutation(EKEntityType entity, EKCalendar *calendar, NSDictionary *op, NSDictionary *approved) {
  if (!calendar.allowsContentModifications || ![op[@"scope"] isEqual:@"this"]) return nil;
  NSTimeZone *zone = [NSTimeZone timeZoneWithName:op[@"timeZone"]];
  if (!zone) return nil;
  NSString *action = op[@"action"];
  EKCalendarItem *item = nil;
  if (op[@"id"]) {
    if (entity == EKEntityTypeEvent) {
      NSDate *start = date(op[@"occurrenceStart"]);
      for (EKEvent *candidate in events(calendar,start,[start dateByAddingTimeInterval:1])) {
        if ([candidate.calendarItemIdentifier isEqual:op[@"id"]] &&
            [candidate.startDate isEqualToDate:start]) {
          if (item || candidate.hasAttendees || candidate.allDay) return nil;
          item = candidate;
        }
      }
    } else {
      item = [store calendarItemWithIdentifier:op[@"id"]];
      if (![item isKindOfClass:EKReminder.class] || item.hasRecurrenceRules) return nil;
    }
    if (!item || ![item.calendar.calendarIdentifier isEqual:calendar.calendarIdentifier]) return nil;
  }
  NSDictionary *preview = @{@"destination":bounded(calendar.title), @"account":bounded(calendar.source.title),
                            @"current":item ? row(item) : NSNull.null, @"change":op};
  if (!approved) return preview;
  if (![preview isEqual:approved] || [EKEventStore authorizationStatusForEntityType:entity] != EKAuthorizationStatusFullAccess) return nil;
  NSError *error = nil;
  if (entity == EKEntityTypeEvent) {
    EKEvent *event = (EKEvent *)item ?: [EKEvent eventWithEventStore:store];
    if (!item) event.calendar = calendar;
    event.title = op[@"title"];
    event.timeZone = zone;
    event.startDate = date(op[@"start"]);
    event.endDate = date(op[@"end"]);
    if (!event.startDate || !event.endDate || ![store saveEvent:event span:EKSpanThisEvent commit:YES error:&error]) return nil;
    return row(event);
  }
  EKReminder *reminder = (EKReminder *)item ?: [EKReminder reminderWithEventStore:store];
  if (!item) reminder.calendar = calendar;
  if ([action isEqual:@"completeReminder"]) {
    reminder.completed = YES;
  } else {
    reminder.title = op[@"title"];
    if (op[@"due"]) {
      NSDate *due = date(op[@"due"]);
      if (!due) return nil;
      NSCalendar *gregorian = [NSCalendar calendarWithIdentifier:NSCalendarIdentifierGregorian];
      gregorian.timeZone = zone;
      reminder.dueDateComponents = [gregorian components:NSCalendarUnitYear|NSCalendarUnitMonth|
        NSCalendarUnitDay|NSCalendarUnitHour|NSCalendarUnitMinute|NSCalendarUnitSecond|NSCalendarUnitTimeZone fromDate:due];
    }
  }
  return [store saveReminder:reminder commit:YES error:&error] ? row(reminder) : nil;
}

static id execute(NSDictionary *input) {
  EKEntityType entity = [input[@"entity"] isEqual:@"calendar"] ? EKEntityTypeEvent : EKEntityTypeReminder;
  if ([input[@"kind"] isEqual:@"status"]) return authorization(entity);
  if (!store) store = [EKEventStore new];
  if ([input[@"kind"] isEqual:@"request"]) {
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    EKEventStoreRequestAccessCompletionHandler handler = ^(BOOL granted, NSError *error) {
      dispatch_semaphore_signal(done);
    };
    // Recheck at the actual handoff, even if an earlier read held the serial queue.
    dispatch_sync(dispatch_get_main_queue(), ^{
      if (!NSApp.isActive || !NSApp.keyWindow) {
        dispatch_semaphore_signal(done);
      } else if (entity == EKEntityTypeEvent) {
        [store requestFullAccessToEventsWithCompletion:handler];
      } else {
        [store requestFullAccessToRemindersWithCompletion:handler];
      }
    });
    dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC));
    return authorization(entity);
  }
  if ([EKEventStore authorizationStatusForEntityType:entity] != EKAuthorizationStatusFullAccess) return nil;
  [store reset];
  NSDictionary *op = input[@"operation"];
  NSString *action = op[@"action"];
  NSArray *calendars = [store calendarsForEntityType:entity];
  if ([action isEqual:@"listCalendars"] || [action isEqual:@"listReminderLists"]) {
    NSMutableArray *results = [NSMutableArray array];
    for (EKCalendar *entry in calendars) {
      [results addObject:@{@"id":entry.calendarIdentifier,@"title":bounded(entry.title),
        @"account":bounded(entry.source.title),@"writable":@(entry.allowsContentModifications)}];
      if (results.count == 100) break;
    }
    return results;
  }
  for (EKCalendar *calendar in calendars) {
    if (![calendar.calendarIdentifier isEqual:op[@"calendarId"]]) continue;
    if ([action isEqual:@"listReminders"]) return reminders(calendar,op);
    if ([action isEqual:@"listEvents"]) {
      NSTimeZone *zone = [NSTimeZone timeZoneWithName:op[@"timeZone"]];
      if (!zone) return nil;
      NSArray *found = events(calendar,date(op[@"start"]),date(op[@"end"]));
      if (!found) return nil;
      NSMutableArray *results = [NSMutableArray array];
      for (EKEvent *event in found) {
        if (results.count >= [op[@"limit"] unsignedIntegerValue]) break;
        NSMutableDictionary *entry = [row(event) mutableCopy];
        entry[@"start"] = stampInZone(event.startDate,zone);
        entry[@"end"] = stampInZone(event.endDate,zone);
        [results addObject:entry];
      }
      return results;
    }
    return mutation(entity,calendar,op,input[@"approved"]);
  }
  return nil;
}

#include "binding.h"
