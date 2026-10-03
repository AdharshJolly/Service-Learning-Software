import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  const token = request.cookies.get('session')?.value;
  const { pathname } = request.nextUrl;

  const isProtectedRoute = pathname.startsWith('/admin') || 
                           pathname.startsWith('/faculty') || 
                           pathname.startsWith('/student');

  if (!token) {
    if (isProtectedRoute) {
      return NextResponse.redirect(new URL('/login', request.url));
    }
    return NextResponse.next();
  }

  try {
    const payloadBase64Url = token.split('.')[1];
    if (!payloadBase64Url) throw new Error('Invalid token');
    
    // Base64Url decode to Base64
    const base64 = payloadBase64Url.replace(/-/g, '+').replace(/_/g, '/');
    const decodedJson = atob(base64);
    const payload = JSON.parse(decodedJson);
    const role = payload.role;

    // Role-based route protection
    if (pathname.startsWith('/admin') && role !== 'ADMIN') {
      return NextResponse.redirect(new URL(getRoleDashboard(role), request.url));
    }
    if (pathname.startsWith('/faculty') && role !== 'FACULTY') {
      return NextResponse.redirect(new URL(getRoleDashboard(role), request.url));
    }
    if (pathname.startsWith('/student') && role !== 'STUDENT') {
      return NextResponse.redirect(new URL(getRoleDashboard(role), request.url));
    }

    // Redirect logged in users away from login/landing page to their dashboard
    if (pathname === '/login' || pathname === '/') {
      return NextResponse.redirect(new URL(getRoleDashboard(role), request.url));
    }
  } catch (e) {
    // If token parsing fails on a protected route, force login
    if (isProtectedRoute) {
      return NextResponse.redirect(new URL('/login', request.url));
    }
  }

  return NextResponse.next();
}

function getRoleDashboard(role: string): string {
  switch (role) {
    case 'ADMIN': return '/admin/dashboard';
    case 'FACULTY': return '/faculty/dashboard';
    case 'STUDENT': return '/student/dashboard';
    default: return '/login';
  }
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
