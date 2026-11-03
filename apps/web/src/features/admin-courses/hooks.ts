import type { AdminCourseDetail, AdminSection } from '@avp/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useToast } from '../../hooks/useToast';
import { errorMessage } from '../../lib/form-errors';
import { adminVideoKeys } from '../admin-videos/query-keys';
import { courseKeys } from '../courses/query-keys';
import { fetchAdminCategories, fetchAdminCourse } from './api';
import { adminCourseKeys } from './query-keys';

export function useAdminCourse(courseId: string) {
  return useQuery({
    queryKey: adminCourseKeys.detail(courseId),
    queryFn: () => fetchAdminCourse(courseId),
  });
}

export function useAdminCategories() {
  return useQuery({ queryKey: adminCourseKeys.categories, queryFn: fetchAdminCategories });
}

/**
 * After any course change: the admin lists and the public catalogue may now be out of date.
 * (Public pages are refetched the next time they are opened.) Resolves once the lists on
 * screen have been refetched.
 */
export function refreshCourseLists(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: adminCourseKeys.lists }),
    queryClient.invalidateQueries({ queryKey: adminCourseKeys.categories }),
    queryClient.invalidateQueries({ queryKey: courseKeys.all }),
    queryClient.invalidateQueries({ queryKey: courseKeys.categories }),
  ]);
}

/** `refreshCourseLists` without waiting for the refetches. */
export function invalidateCourseLists(queryClient: QueryClient): void {
  void refreshCourseLists(queryClient);
}

/** Stores a course returned by a mutation, so the editor shows the server's version at once. */
export function storeCourse(queryClient: QueryClient, course: AdminCourseDetail): void {
  queryClient.setQueryData(adminCourseKeys.detail(course.id), course);
  invalidateCourseLists(queryClient);
}

/**
 * A curriculum mutation. Sections returned by the server (reorder/move) replace the cached
 * ones straight away; the course is then refetched for its counts and publish checklist.
 */
export function useCurriculumMutation<TVariables, TResult>(
  courseId: string,
  mutationFn: (variables: TVariables) => Promise<TResult>,
  messages: { success?: string | ((variables: TVariables) => string); error: string },
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    // Shared by one course's curriculum changes, so the builder knows when any is saving.
    mutationKey: adminCourseKeys.curriculumMutation(courseId),
    mutationFn,
    onSuccess: (result, variables) => {
      if (Array.isArray(result)) {
        queryClient.setQueryData<AdminCourseDetail>(adminCourseKeys.detail(courseId), (course) =>
          course ? { ...course, sections: result as AdminSection[] } : course,
        );
      }
      const success =
        typeof messages.success === 'function' ? messages.success(variables) : messages.success;
      if (success) toast({ variant: 'success', title: success });
    },
    onError: (error) =>
      toast({ variant: 'error', title: messages.error, description: errorMessage(error) }),
    // Returning the refetch keeps the mutation pending (and the builder busy) until the fresh
    // curriculum has arrived, so no reorder is built from a list that lacks a just-added item.
    onSettled: () =>
      Promise.all([
        refreshCourseLists(queryClient),
        queryClient.invalidateQueries({ queryKey: adminCourseKeys.detail(courseId) }),
        // The library counts the lessons that use each video.
        queryClient.invalidateQueries({ queryKey: adminVideoKeys.lists }),
      ]),
  });
}
