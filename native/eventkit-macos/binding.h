// Node-API values stay on the JavaScript thread. Native I/O runs off the UI thread.
#ifndef ADDON_LABEL
#define ADDON_LABEL "EventKit"
#define ADDON_QUEUE "ai.knotport.eventkit"
#endif
typedef struct {
  napi_async_work work;
  napi_deferred deferred;
  char *input;
  char *output;
} Job;

static void run(napi_env env, void *data) {
  Job *job = data;
  dispatch_block_t work = ^{
    @autoreleasepool {
      @try {
        NSData *bytes = [NSData dataWithBytes:job->input length:strlen(job->input)];
        NSDictionary *input = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil];
        id value = execute(input);
        if (value) {
          NSData *json = [NSJSONSerialization dataWithJSONObject:@{@"value":value} options:0 error:nil];
          const char *text = [[[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] UTF8String];
          if (text) job->output = strdup(text);
        }
      } @catch (NSException *exception) {
        // Do not surface account or item details through exception descriptions.
      }
    }
  };
#ifdef ADDON_QUEUE
  dispatch_sync(queue, work);
#else
  work();
#endif
}

static void finish(napi_env env, napi_status status, void *data) {
  Job *job = data;
  napi_value result;
  napi_create_string_utf8(env,job->output ?: "{}",NAPI_AUTO_LENGTH,&result);
  napi_resolve_deferred(env,job->deferred,result);
  napi_delete_async_work(env,job->work);
  free(job->input);
  free(job->output);
  free(job);
}

static napi_value perform(napi_env env,napi_callback_info info) {
  size_t argc=1, length=0;
  napi_value input, promise, name;
  napi_get_cb_info(env,info,&argc,&input,NULL,NULL);
  if (!argc || napi_get_value_string_utf8(env,input,NULL,0,&length)!=napi_ok || length>65536) {
    napi_throw_type_error(env,NULL,"Invalid " ADDON_LABEL " request");
    return NULL;
  }
  Job *job=calloc(1,sizeof(Job));
  job->input=calloc(length+1,1);
  napi_get_value_string_utf8(env,input,job->input,length+1,&length);
  napi_create_string_utf8(env,ADDON_LABEL,NAPI_AUTO_LENGTH,&name);
  napi_create_promise(env,&job->deferred,&promise);
  napi_create_async_work(env,NULL,name,run,finish,job,&job->work);
  if (napi_queue_async_work(env,job->work)!=napi_ok) finish(env,napi_cancelled,job);
  return promise;
}

NAPI_MODULE_INIT() {
#ifdef ADDON_QUEUE
  queue=dispatch_queue_create(ADDON_QUEUE,DISPATCH_QUEUE_SERIAL);
#endif
  napi_value fn;
  napi_create_function(env,"perform",NAPI_AUTO_LENGTH,perform,NULL,&fn);
  napi_set_named_property(env,exports,"perform",fn);
  return exports;
}
