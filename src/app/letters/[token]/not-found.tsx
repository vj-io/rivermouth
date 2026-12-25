import Link from 'next/link';
export default function NoLetter() {
  return (
    <div className="page pt-16">
      <h1 className="text-40 sm:text-64">There is no letter at this address.</h1>
      <p className="mt-5 measure">Letter pages have long private addresses, and one missing character is enough to miss. Copy the whole address again, or write a new letter.</p>
      <Link href="/#write" className="btn mt-6">Write a letter</Link>
    </div>
  );
}
