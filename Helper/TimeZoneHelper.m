#include <errno.h>
#include <spawn.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
#include <xpc/xpc.h>

static bool set_time_zone(const char *requested)
{
    const char *zone;
    if (requested && strcmp(requested, "Asia/Shanghai") == 0) {
        zone = "Asia/Shanghai";
    } else if (requested && strcmp(requested, "America/New_York") == 0) {
        zone = "America/New_York";
    } else {
        return false;
    }

    char *const args[] = {"systemsetup", "-settimezone", (char *)zone, NULL};
    char *const environment[] = {"PATH=/usr/bin:/bin:/usr/sbin:/sbin", NULL};
    pid_t child;
    if (posix_spawn(&child, "/usr/sbin/systemsetup", NULL, NULL, args, environment) != 0) {
        return false;
    }
    int status;
    pid_t result;
    do {
        result = waitpid(child, &status, 0);
    } while (result < 0 && errno == EINTR);
    return result == child && WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

int main(void)
{
    if (geteuid() != 0) {
        return EXIT_FAILURE;
    }

    xpc_connection_t listener = xpc_connection_create_mach_service(
        STUDIO_ZONE_HELPER_ID, dispatch_get_main_queue(), XPC_CONNECTION_MACH_SERVICE_LISTENER);
    if (xpc_connection_set_peer_code_signing_requirement(listener, STUDIO_ZONE_CLIENT_REQUIREMENT) != 0) {
        return EXIT_FAILURE;
    }
    xpc_connection_set_event_handler(listener, ^(xpc_object_t event) {
        if (xpc_get_type(event) != XPC_TYPE_CONNECTION) {
            return;
        }
        xpc_connection_t peer = (xpc_connection_t)event;
        xpc_connection_set_target_queue(peer, dispatch_get_main_queue());
        xpc_connection_set_event_handler(peer, ^(xpc_object_t request) {
            if (xpc_get_type(request) != XPC_TYPE_DICTIONARY) {
                return;
            }
            xpc_object_t reply = xpc_dictionary_create_reply(request);
            if (!reply) {
                return;
            }
            bool completed = set_time_zone(xpc_dictionary_get_string(request, "zone"));
            xpc_dictionary_set_bool(reply, "completed", completed);
            xpc_connection_send_message(peer, reply);
        });
        xpc_connection_activate(peer);
    });
    xpc_connection_activate(listener);
    dispatch_main();
}
